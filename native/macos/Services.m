#if CAP_SERVICES
#import "Desktop.h"
#import <Security/Security.h>
#import <dirent.h>
#import <fcntl.h>
#import <poll.h>
#import <spawn.h>
#import <sqlite3.h>
#import <sys/socket.h>
#import <sys/stat.h>
#import <sys/wait.h>

static BOOL string(id value) { return [value isKindOfClass:NSString.class]; }
static BOOL component(NSString *name) {
    return string(name) && name.length && ![name isEqual:@"."] && ![name isEqual:@".."] &&
        [name rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        ![name containsString:@"/"] && ![name containsString:@"\\"] && name.fileSystemRepresentation;
}

static NSString *invalid(void) { return CapError(@"invalid_argument", @"Invalid service arguments."); }
static NSString *denied(void) { return CapError(@"forbidden", @"Service or resource is not allowed."); }

static NSString *appRoot(NSString *appID) {
#if CAP_TEST
    NSString *base = NSProcessInfo.processInfo.environment[@"CAP_TEST_DIR"];
    if (!base.isAbsolutePath) return nil;
#else
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *base = [fm URLForDirectory:NSApplicationSupportDirectory inDomain:NSUserDomainMask
                       appropriateForURL:nil create:YES error:nil].path;
#endif
    // Resolve system aliases such as /var before appending any app-owned components.
    char resolved[PATH_MAX];
    if (!base || !realpath(base.fileSystemRepresentation, resolved)) return nil;
    NSString *root = [[NSString stringWithUTF8String:resolved] stringByAppendingPathComponent:appID];
    if (!root || (mkdir(root.fileSystemRepresentation, 0700) && errno != EEXIST)) return nil;
    struct stat st;
    if (lstat(root.fileSystemRepresentation, &st) || !S_ISDIR(st.st_mode)) return nil;
    return root;
}

static int openDirectory(int parent, const char *name, BOOL create) {
    if (create && mkdirat(parent, name, 0700) && errno != EEXIST) return -1;
    return openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
}

static NSString *listFiles(int fd) {
    DIR *dir = fdopendir(fd);
    if (!dir) { close(fd); return nil; }
    NSMutableArray *names = [NSMutableArray array];
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(dir);
        if (!entry) {
            if (errno) names = nil;
            break;
        }
        NSString *name = [NSString stringWithUTF8String:entry->d_name];
        struct stat st;
        if (!component(name) || fstatat(fd, entry->d_name, &st, AT_SYMLINK_NOFOLLOW)) continue;
        if (S_ISDIR(st.st_mode) || (S_ISREG(st.st_mode) && st.st_nlink == 1)) [names addObject:name.precomposedStringWithCanonicalMapping];
        if (names.count > 4096) { names = nil; break; }
    }
    closedir(dir);
    return names ? CapOK([names sortedArrayUsingSelector:@selector(compare:)]) : nil;
}

static BOOL writeFile(int dir, const char *name, NSData *data) {
    const char *temp = NSUUID.UUID.UUIDString.UTF8String;
    int fd = openat(dir, temp, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return NO;
    size_t offset = 0;
    while (offset < data.length) {
        ssize_t count = write(fd, (const char *)data.bytes + offset, data.length - offset);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) break;
        offset += count;
    }
    if (!close(fd) && offset == data.length && !renameat(dir, temp, dir, name)) return YES;
    unlinkat(dir, temp, 0);
    return NO;
}

static NSString *fileOperation(int dir, const char *name, NSString *method, NSString *text) {
    struct stat st;
    BOOL exists = !fstatat(dir, name, &st, AT_SYMLINK_NOFOLLOW);
    if (!exists && errno != ENOENT) return nil;
    if (exists && !(S_ISREG(st.st_mode) && st.st_nlink == 1) &&
        !([method isEqual:@"cap.fs.stat"] && S_ISDIR(st.st_mode))) return denied();
    if ([method isEqual:@"cap.fs.write"]) {
        NSData *bytes = [text dataUsingEncoding:NSUTF8StringEncoding];
        return bytes && bytes.length <= CAP_TEXT_LIMIT && writeFile(dir, name, bytes) ? CapOK(nil) : nil;
    }
    if (!exists) return CapOK(nil);
    if ([method isEqual:@"cap.fs.remove"]) return unlinkat(dir, name, 0) ? nil : CapOK(nil);
    if ([method isEqual:@"cap.fs.stat"])
        return CapOK(@(st.st_mtimespec.tv_sec * 1000LL + st.st_mtimespec.tv_nsec / 1000000));

    int fd = openat(dir, name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0) return nil;
    NSString *value = nil;
    if (!fstat(fd, &st) && S_ISREG(st.st_mode) && st.st_nlink == 1 &&
        st.st_size >= 0 && st.st_size <= CAP_TEXT_LIMIT) {
        NSMutableData *bytes = [NSMutableData dataWithLength:st.st_size];
        size_t offset = 0;
        while (offset < bytes.length) {
            ssize_t n = read(fd, (char *)bytes.mutableBytes + offset, bytes.length - offset);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) break;
            offset += n;
        }
        if (offset == bytes.length)
            value = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
    }
    close(fd);
    return value ? CapOK(value) : nil;
}

static NSString *files(NSString *method, NSDictionary *args, NSString *root) {
    NSString *path = args[@"path"];
    BOOL write = [method isEqual:@"cap.fs.write"], list = [method isEqual:@"cap.fs.list"];
    if (!string(path) || path.length > 1024 || (write && !string(args[@"text"]))) return invalid();
    NSArray *parts = list && (!path.length || [path isEqual:@"."]) ? @[] : [path componentsSeparatedByString:@"/"];
    for (NSString *part in parts) if (!component(part)) return denied();

    NSString *error = CapError(@"fs", @"Could not access the local file.");
    int dir = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_CLOEXEC);
    if (dir < 0) return error;
    // Pin every directory while resolving the next component, including on writes.
    NSUInteger count = parts.count - (list ? 0 : 1);
    for (NSUInteger i = 0; i <= count; ++i) {
        const char *part = i ? [parts[i - 1] fileSystemRepresentation] : "Files";
        int child = openDirectory(dir, part, write || !i);
        int failure = errno;
        close(dir);
        if (child < 0) return !write && !list && failure == ENOENT ? CapOK(nil) : error;
        dir = child;
    }
    if (list) return listFiles(dir) ?: error;
    NSString *result = fileOperation(dir, [parts.lastObject fileSystemRepresentation], method, args[@"text"]);
    close(dir);
    return result ?: error;
}

static NSString *secure(NSString *method, NSDictionary *args, NSString *appID) {
    NSString *key = args[@"key"], *value = args[@"value"];
    BOOL get = [method isEqual:@"cap.secure.get"], set = [method isEqual:@"cap.secure.set"];
    if (!string(key) || !key.length || key.length > 256 ||
        [key rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
        (set && !string(value))) return invalid();
#if CAP_TEST
    static NSMutableDictionary *items;
    if (!items) items = [NSMutableDictionary dictionary];
    if (!items[appID]) items[appID] = [NSMutableDictionary dictionary];
    if (get) return CapOK(items[appID][key]);
    items[appID][key] = set ? value : nil;
    return CapOK(nil);
#else
    NSMutableDictionary *query = [@{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: [@"dev.capillary." stringByAppendingString:appID],
        (__bridge id)kSecAttrAccount: key,
    } mutableCopy];
    OSStatus status;
    if (get) {
        query[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef result = NULL;
        status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        NSData *bytes = CFBridgingRelease(result);
        if (status == errSecSuccess) {
            NSString *secret = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
            if (secret) return CapOK(secret);
        }
    } else if (set) {
        NSDictionary *data = @{(__bridge id)kSecValueData: [value dataUsingEncoding:NSUTF8StringEncoding]};
        status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)data);
        if (status == errSecItemNotFound) {
            [query addEntriesFromDictionary:data];
            status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
        }
    } else status = SecItemDelete((__bridge CFDictionaryRef)query);
    if ((!get && status == errSecSuccess) || (!set && status == errSecItemNotFound)) return CapOK(nil);
    return CapError(@"secure", @"Keychain operation failed.");
#endif
}

// Reject SQL features that can reach other files, alter connection policy, or
// hold state beyond one invocation. This also catches ATTACH via VACUUM INTO.
static int authorize(void *context, int action, const char *a, const char *b, const char *db, const char *trigger) {
    switch (action) {
        case SQLITE_ATTACH: case SQLITE_DETACH: case SQLITE_PRAGMA:
        case SQLITE_CREATE_VTABLE: case SQLITE_DROP_VTABLE:
        case SQLITE_TRANSACTION: case SQLITE_SAVEPOINT:
            return SQLITE_DENY;
        case SQLITE_FUNCTION:
            if (!strcasecmp(b, "load_extension") || !strcasecmp(b, "readfile") || !strcasecmp(b, "writefile"))
                return SQLITE_DENY;
    }
    return SQLITE_OK;
}

static int stopQuery(void *deadline) {
    return NSProcessInfo.processInfo.systemUptime >= *(double *)deadline;
}

static BOOL bindParameter(sqlite3_stmt *stmt, int index, id value) {
    if (value == NSNull.null) return sqlite3_bind_null(stmt, index) == SQLITE_OK;
    if (string(value))
        return sqlite3_bind_text(stmt, index, [value UTF8String], (int)[value lengthOfBytesUsingEncoding:NSUTF8StringEncoding],
                                 SQLITE_TRANSIENT) == SQLITE_OK;
    if (![value isKindOfClass:NSNumber.class]) return NO;
    if (CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
        return sqlite3_bind_int(stmt, index, [value boolValue]) == SQLITE_OK;
    if (CFNumberIsFloatType((__bridge CFNumberRef)value))
        return isfinite([value doubleValue]) && sqlite3_bind_double(stmt, index, [value doubleValue]) == SQLITE_OK;
    return sqlite3_bind_int64(stmt, index, [value longLongValue]) == SQLITE_OK;
}

static id column(sqlite3_stmt *stmt, int i) {
    switch (sqlite3_column_type(stmt, i)) {
        case SQLITE_NULL: return NSNull.null;
        case SQLITE_INTEGER: return @(sqlite3_column_int64(stmt, i));
        case SQLITE_FLOAT: {
            double value = sqlite3_column_double(stmt, i);
            return isfinite(value) ? @(value) : nil;
        }
        case SQLITE_TEXT: {
            const unsigned char *bytes = sqlite3_column_text(stmt, i);
            return bytes ? [[NSString alloc] initWithBytes:bytes length:sqlite3_column_bytes(stmt, i)
                                                 encoding:NSUTF8StringEncoding] : nil;
        }
        default: return nil;
    }
}

static NSArray *rows(sqlite3_stmt *stmt, NSArray *params) {
    if (!stmt || sqlite3_bind_parameter_count(stmt) != params.count) return nil;
    for (NSUInteger i = 0; i < params.count; ++i)
        if (!bindParameter(stmt, (int)i + 1, params[i])) return nil;
    NSMutableArray *rows = [NSMutableArray array];
    NSMutableArray *names = [NSMutableArray array];
    NSUInteger remaining = CAP_TEXT_LIMIT;
    int status;
    while ((status = sqlite3_step(stmt)) == SQLITE_ROW) {
        if (rows.count >= 10000) return nil;
        @autoreleasepool {
            NSMutableDictionary *row = [NSMutableDictionary dictionary];
            for (int i = 0; i < sqlite3_column_count(stmt); ++i) {
                if (!rows.count) {
                    const char *name = sqlite3_column_name(stmt, i);
                    if (!name) return nil;
                    [names addObject:[NSString stringWithUTF8String:name]];
                }
                id value = column(stmt, i);
                if (!value || row[names[i]]) return nil;
                NSUInteger size = [names[i] lengthOfBytesUsingEncoding:NSUTF8StringEncoding] +
                    (string(value) ? [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] : 24) + 6;
                if (size > remaining) return nil;
                remaining -= size;
                row[names[i]] = value;
            }
            [rows addObject:row];
        }
    }
    return status == SQLITE_DONE ? rows : nil;
}

static NSString *query(NSDictionary *args, NSString *root) {
    NSString *sql = args[@"sql"];
    NSArray *params = args[@"params"];
    if (!string(sql) || ![params isKindOfClass:NSArray.class] ||
        strlen(sql.UTF8String) != [sql lengthOfBytesUsingEncoding:NSUTF8StringEncoding]) return invalid();
    NSString *path = [root stringByAppendingPathComponent:@"Data.sqlite"];
    for (NSString *suffix in @[@"", @"-wal", @"-journal", @"-shm"]) {
        struct stat st;
        if (lstat([path stringByAppendingString:suffix].fileSystemRepresentation, &st)) {
            if (errno != ENOENT) return denied();
        } else if (!S_ISREG(st.st_mode) || st.st_nlink != 1) return denied();
    }
    sqlite3 *db = NULL;
    sqlite3_stmt *stmt = NULL;
    NSArray *result = nil;
    int flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOFOLLOW;
    if (sqlite3_open_v2(path.fileSystemRepresentation, &db, flags, NULL) == SQLITE_OK &&
        sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL) == SQLITE_OK &&
        sqlite3_db_config(db, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, NULL) == SQLITE_OK &&
        sqlite3_set_authorizer(db, authorize, NULL) == SQLITE_OK) {
        sqlite3_limit(db, SQLITE_LIMIT_LENGTH, CAP_TEXT_LIMIT);
        sqlite3_limit(db, SQLITE_LIMIT_COLUMN, 256);
        sqlite3_limit(db, SQLITE_LIMIT_ATTACHED, 0);
        sqlite3_busy_timeout(db, 1000);
        double deadline = NSProcessInfo.processInfo.systemUptime + 5;
        sqlite3_progress_handler(db, 1000, stopQuery, &deadline);
        const char *tail;
        if (sqlite3_prepare_v2(db, sql.UTF8String, -1, &stmt, &tail) == SQLITE_OK &&
            !tail[strspn(tail, " \t\r\n\f")]) result = rows(stmt, params);
        sqlite3_progress_handler(db, 0, NULL, NULL);
    }
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result ? CapOK(result) : CapError(@"sqlite", @"Query failed or exceeded the result limit.");
}

@interface CapHTTP : NSObject <NSURLSessionDataDelegate>
@property (strong) NSMutableData *body;
@property (strong) dispatch_semaphore_t finished;
@property NSInteger status;
@end

@implementation CapHTTP
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completionHandler {
    // Return the 3xx response. A new destination always needs a fresh authorized request.
    completionHandler(nil);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
    if (data.length > CAP_TEXT_LIMIT - self.body.length) {
        self.body = nil;
        [task cancel];
    } else [self.body appendData:data];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    if (!error && [task.response isKindOfClass:NSHTTPURLResponse.class])
        self.status = ((NSHTTPURLResponse *)task.response).statusCode;
    dispatch_semaphore_signal(self.finished);
}
@end

static BOOL allowed(NSArray *list, NSString *item) {
    if (![list isKindOfClass:NSArray.class] || !string(item) || !item.length) return NO;
    for (id entry in list) if (!string(entry) || ![entry length]) return NO;
    return [list containsObject:item];
}

static NSString *request(NSDictionary *args, NSArray *hosts, NSURLSessionConfiguration *config) {
    NSString *method = args[@"method"], *body = args[@"body"];
    if (!string(args[@"url"]) || !([method isEqual:@"POST"] || [method isEqual:@"GET"]) ||
        (body && (!string(body) || ![method isEqual:@"POST"]))) return invalid();
    NSString *raw = args[@"url"];
    if ([raw lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 8192 || [raw containsString:@"\\"]) return denied();
    NSURL *url = [NSURL URLWithString:raw encodingInvalidCharacters:NO];
    if (![url.scheme.lowercaseString isEqual:@"https"] || url.user || url.password ||
        (url.port && (url.port.integerValue < 1 || url.port.integerValue > 65535)) ||
        !allowed(hosts, url.host.lowercaseString)) return denied();

    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = method;
    if (body) {
        req.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
        NSString *type = [args[@"contentType"] isEqual:@"application/json"] ?
            @"application/json; charset=utf-8" : @"text/plain; charset=utf-8";
        [req setValue:type forHTTPHeaderField:@"Content-Type"];
    }
    config.HTTPCookieStorage = nil;
    config.URLCredentialStorage = nil;
    config.URLCache = nil;
    config.timeoutIntervalForRequest = 10;
    config.timeoutIntervalForResource = 15;
    CapHTTP *sink = [CapHTTP new];
    sink.body = [NSMutableData data];
    sink.finished = dispatch_semaphore_create(0);
    NSURLSession *session = [NSURLSession sessionWithConfiguration:config delegate:sink delegateQueue:nil];
    [[session dataTaskWithRequest:req] resume];
    long timedOut = dispatch_semaphore_wait(sink.finished, dispatch_time(DISPATCH_TIME_NOW, 16 * NSEC_PER_SEC));
    [session invalidateAndCancel];
    if (timedOut) return CapError(@"timeout", @"Request timed out.");
    NSString *text = sink.body ? [[NSString alloc] initWithData:sink.body encoding:NSUTF8StringEncoding] : nil;
    if (!text || !sink.status) return CapError(@"http", @"Request failed or response exceeded 1 MiB of UTF-8.");
    return CapOK(@{@"status": @(sink.status), @"body": text});
}

static BOOL launchHelper(const char *path, int child, pid_t *pid) {
    posix_spawn_file_actions_t actions;
    posix_spawnattr_t attrs;
    if (posix_spawnattr_init(&attrs)) return NO;
    if (posix_spawn_file_actions_init(&actions)) {
        posix_spawnattr_destroy(&attrs);
        return NO;
    }
    char *argv[] = {(char *)path, NULL};
    char *env[] = {"PATH=/usr/bin:/bin", NULL};
    BOOL ok = !posix_spawnattr_setflags(&attrs, POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETPGROUP) &&
              !posix_spawnattr_setpgroup(&attrs, 0) &&
              !posix_spawn_file_actions_adddup2(&actions, child, STDIN_FILENO) &&
              !posix_spawn_file_actions_adddup2(&actions, child, STDOUT_FILENO) &&
              !posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0) &&
              !posix_spawn(pid, path, &actions, &attrs, argv, env);
    posix_spawn_file_actions_destroy(&actions);
    posix_spawnattr_destroy(&attrs);
    return ok;
}

// Pump both directions concurrently so a helper writing before reading cannot
// deadlock the worker. Half-close stdin once the entire JSON value is sent.
static NSData *exchange(int fd, NSData *input, double deadline) {
    NSMutableData *output = [NSMutableData data];
    size_t sent = 0;
    while (NSProcessInfo.processInfo.systemUptime < deadline) {
        struct pollfd p = {fd, POLLIN | (sent < input.length ? POLLOUT : 0), 0};
        int ready = poll(&p, 1, 100);
        if (ready < 0 && errno == EINTR) continue;
        if (ready < 0 || (p.revents & (POLLERR | POLLNVAL))) break;
        if (p.revents & POLLOUT) {
            ssize_t n = write(fd, (const char *)input.bytes + sent, input.length - sent);
            if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
            if (n <= 0) break;
            sent += n;
            if (sent == input.length) shutdown(fd, SHUT_WR);
        }
        if (p.revents & (POLLIN | POLLHUP)) {
            char buf[16384];
            ssize_t n = read(fd, buf, sizeof buf);
            if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
            if (!n && sent == input.length) return output;
            if (n <= 0 || n > CAP_TEXT_LIMIT - output.length) break;
            [output appendBytes:buf length:n];
        }
    }
    return nil;
}

static NSString *runHelper(NSDictionary *args, NSArray *names) {
    NSString *name = args[@"name"];
    if (!allowed(names, name) || !component(name)) return denied();
    if (!args[@"input"]) return invalid();
    NSURL *main = NSBundle.mainBundle.executableURL;
    NSURL *helper = [main.URLByDeletingLastPathComponent URLByAppendingPathComponent:name];
    struct stat app, file;
    if (!main || !helper || stat(main.fileSystemRepresentation, &app) ||
        lstat(helper.fileSystemRepresentation, &file) || !S_ISREG(file.st_mode) ||
        (app.st_dev == file.st_dev && app.st_ino == file.st_ino)) return denied();
    NSData *data = [NSJSONSerialization dataWithJSONObject:args[@"input"] options:NSJSONWritingFragmentsAllowed error:nil];
    if (!data || data.length > CAP_TEXT_LIMIT) return invalid();

    NSString *failure = CapError(@"process", @"Helper failed, timed out, or returned invalid JSON.");
    int pair[2], one = 1;
    if (socketpair(AF_UNIX, SOCK_STREAM, 0, pair)) return failure;
    pid_t pid;
    BOOL started = !setsockopt(pair[0], SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one) &&
                   !fcntl(pair[0], F_SETFL, O_NONBLOCK) && launchHelper(helper.fileSystemRepresentation, pair[1], &pid);
    close(pair[1]);
    if (!started) { close(pair[0]); return failure; }
    double deadline = NSProcessInfo.processInfo.systemUptime + 5;
    NSData *output = exchange(pair[0], data, deadline);
    close(pair[0]);
    int status;
    while (output && NSProcessInfo.processInfo.systemUptime < deadline) {
        pid_t result = waitpid(pid, &status, WNOHANG);
        if (result == pid) {
            if (!WIFEXITED(status) || WEXITSTATUS(status)) return failure;
            id value = [NSJSONSerialization JSONObjectWithData:output options:NSJSONReadingFragmentsAllowed error:nil];
            return value && [NSJSONSerialization isValidJSONObject:@[value]] ? CapOK(value) : failure;
        }
        if (result < 0 && errno != EINTR) return failure;
        usleep(10000);
    }
    kill(-pid, SIGKILL);
    kill(pid, SIGKILL);
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
    return failure;
}

NSString *CapService(NSDictionary *op, NSDictionary *metadata) {
    NSString *method = op[@"method"], *text = op[@"text"], *appID = metadata[@"id"];
    NSDictionary *services = metadata[@"services"];
    if (![services isKindOfClass:NSDictionary.class] || !component(appID) || !string(method)) return denied();
    if (!string(text) || [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > CAP_MAX_REQUEST) return invalid();
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:[text dataUsingEncoding:NSUTF8StringEncoding]
                                                       options:0 error:nil];
    if (![args isKindOfClass:NSDictionary.class]) return invalid();
    NSString *reply;
    if ([method isEqual:@"cap.http.request"]) {
        reply = request(args, services[@"http"], NSURLSessionConfiguration.ephemeralSessionConfiguration);
    } else if ([method isEqual:@"cap.process.run"]) {
        reply = runHelper(args, services[@"process"]);
    } else if (services[@"secure"] == (__bridge id)kCFBooleanTrue &&
               [@[@"cap.secure.get", @"cap.secure.set", @"cap.secure.remove"] containsObject:method]) {
        reply = secure(method, args, appID);
    } else if (services[@"sqlite"] == (__bridge id)kCFBooleanTrue && [method isEqual:@"cap.sqlite.query"]) {
        NSString *root = appRoot(appID);
        reply = root ? query(args, root) : nil;
    } else if (services[@"fs"] == (__bridge id)kCFBooleanTrue &&
               [@[@"cap.fs.read", @"cap.fs.write", @"cap.fs.list", @"cap.fs.remove", @"cap.fs.stat"] containsObject:method]) {
        NSString *root = appRoot(appID);
        reply = root ? files(method, args, root) : nil;
    } else return denied();
    if (!reply) return CapError(@"storage", @"Could not access the app data directory.");
    if ([reply lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > CAP_MAX_REPLY)
        return CapError(@"too_large", @"Service reply exceeds 4 MiB.");
    return reply;
}
#endif
