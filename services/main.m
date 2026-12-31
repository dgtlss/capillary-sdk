#import "ServiceKit.h"
#import <CommonCrypto/CommonDigest.h>
#import <dirent.h>
#import <fcntl.h>
#import <sys/file.h>
#import <sys/stat.h>
#import <unistd.h>

NSDictionary *failure(NSString *reason) {
    return @{@"ok": @NO, @"error": reason};
}

BOOL validName(id name) {
    if (![name isKindOfClass:NSString.class] || ![name length] || [name length] > 96) return NO;
    for (NSUInteger i = 0; i < [name length]; i++) {
        unichar c = [name characterAtIndex:i];
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
              (i && (c == '.' || c == '_' || c == '-')))) return NO;
    }
    return YES;
}

BOOL integer(id value, NSInteger min, NSInteger max) {
    if (![value isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
        return NO;
    double n = [value doubleValue];
    return n >= min && n <= max && trunc(n) == n;
}

static int openRoot(void) {
    int flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC;
#ifdef SERVICEKIT_TEST
    // Only test binaries inherit their disposable working directory from the fixture.
    int fd = open(".", flags);
    NSArray *parts = @[APP_ID, @"ServiceKit"];
#else
    int fd = open(NSHomeDirectory().fileSystemRepresentation, flags);
    NSArray *parts = @[@"Library", @"Application Support", APP_ID, @"ServiceKit"];
#endif
    for (NSString *part in parts) {
        if (fd < 0) return -1;
        const char *name = part.UTF8String;
        int child = -1;
        if (!mkdirat(fd, name, 0700) || errno == EEXIST) child = openat(fd, name, flags);
        close(fd);
        fd = child;
    }
    struct stat st;
    if (fd >= 0 && (fstat(fd, &st) || st.st_uid != geteuid() || (st.st_mode & 077))) {
        close(fd);
        return -1;
    }
    return fd;
}

static BOOL regular(struct stat st) {
    return S_ISREG(st.st_mode) && st.st_nlink == 1 && st.st_uid == geteuid() && st.st_size >= 0;
}

static int openFile(int root, NSString *name, int flags, struct stat *st) {
    if (!validName(name) || fstatat(root, name.UTF8String, st, AT_SYMLINK_NOFOLLOW) || !regular(*st)) return -1;
    int fd = openat(root, name.UTF8String, flags | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    if (fd >= 0 && (fstat(fd, st) || !regular(*st))) {
        close(fd);
        return -1;
    }
    return fd;
}

// Wait for a writer to finish before taking a length snapshot. Once opened,
// subsequent appends cannot change the bytes up to the captured length.
static int openReader(int root, NSString *name, struct stat *st) {
    if (flock(root, LOCK_SH)) return -1;
    int fd = openFile(root, name, O_RDONLY, st);
    flock(root, LOCK_UN);
    return fd;
}

static NSData *readBytes(int fd, off_t offset, NSUInteger length) {
    NSMutableData *data = [NSMutableData dataWithLength:length];
    for (NSUInteger i = 0; i < length;) {
        ssize_t n = pread(fd, (char *)data.mutableBytes + i, length - i, offset + i);
        if (n <= 0) return nil;
        i += n;
    }
    return data;
}

NSData *loadFile(int root, NSString *name, NSUInteger limit) {
    struct stat st;
    int fd = openReader(root, name, &st);
    if (fd < 0) return nil;
    NSData *data = st.st_size <= limit ? readBytes(fd, 0, st.st_size) : nil;
    close(fd);
    return data;
}

static NSDictionary *readChunk(int root, NSDictionary *req) {
    NSNumber *offset = req[@"offset"] ?: @0, *length = req[@"length"] ?: @(chunkLimit);
    if (!integer(offset, 0, storeLimit) || !integer(length, 1, chunkLimit)) return failure(@"invalid");
    struct stat st;
    int fd = openReader(root, req[@"name"], &st);
    if (fd < 0) return failure(@"file");
    off_t start = offset.longLongValue;
    NSData *bytes = (start <= st.st_size && st.st_size <= storeLimit)
        ? readBytes(fd, start, MIN(length.longLongValue, st.st_size - start)) : nil;
    close(fd);
    if (!bytes) return failure(@"range");
    return @{@"ok": @YES, @"data": [bytes base64EncodedStringWithOptions:0],
             @"next": @(start + bytes.length), @"size": @(st.st_size),
             @"eof": start + bytes.length == st.st_size ? @YES : @NO};
}

// Use a fresh open file description for each scan so watch never reuses a directory cursor.
static NSArray *scan(int root, off_t *total) {
    int fd = openat(root, ".", O_RDONLY | O_DIRECTORY);
    if (fd < 0) return nil;
    DIR *dir = fdopendir(fd);
    if (!dir) { close(fd); return nil; }
    NSMutableArray *rows = [NSMutableArray array];
    *total = 0;
    BOOL ok = NO;
    while (YES) {
        errno = 0;
        struct dirent *item = readdir(dir);
        if (!item) { ok = !errno; break; }
        if (!strcmp(item->d_name, ".") || !strcmp(item->d_name, "..") ||
            !strcmp(item->d_name, ".DS_Store")) continue;
        NSString *name = [NSString stringWithUTF8String:item->d_name];
        struct stat st;
        if (rows.count >= entryLimit || !validName(name) ||
            fstatat(root, item->d_name, &st, AT_SYMLINK_NOFOLLOW) || !regular(st) ||
            st.st_size > storeLimit - *total) break;
        *total += st.st_size;
        [rows addObject:@{@"name": name, @"size": @(st.st_size),
                          @"modified": @(st.st_mtimespec.tv_sec * 1000LL + st.st_mtimespec.tv_nsec / 1000000),
                          @"nanoseconds": @(st.st_mtimespec.tv_nsec)}];
    }
    closedir(dir);
    return ok ? rows : nil;
}

static NSDictionary *snapshot(int root) {
    off_t total;
    if (flock(root, LOCK_SH)) return failure(@"file");
    NSArray *rows = scan(root, &total);
    flock(root, LOCK_UN);
    if (!rows) return failure(@"store");
    rows = [rows sortedArrayUsingComparator:^NSComparisonResult(id a, id b) {
        return [a[@"name"] compare:b[@"name"] options:NSLiteralSearch];
    }];
    NSData *json = [NSJSONSerialization dataWithJSONObject:rows options:NSJSONWritingSortedKeys error:nil];
    unsigned char hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(json.bytes, (CC_LONG)json.length, hash);
    NSString *revision = [[NSData dataWithBytes:hash length:sizeof hash] base64EncodedStringWithOptions:0];
    return @{@"ok": @YES, @"revision": revision, @"files": rows, @"bytes": @(total)};
}

static NSDictionary *watch(int root, NSDictionary *req) {
    NSString *since = req[@"since"];
    NSNumber *ms = req[@"timeoutMs"] ?: @1000;
    if (![since isKindOfClass:NSString.class] || since.length != 44 || !integer(ms, 1, 2000))
        return failure(@"invalid");
    double deadline = NSProcessInfo.processInfo.systemUptime + ms.doubleValue / 1000;
    while (YES) {
        @autoreleasepool {
            NSDictionary *current = snapshot(root);
            if (![current[@"revision"] isEqual:since]) return current;
            double left = deadline - NSProcessInfo.processInfo.systemUptime;
            if (left <= 0) return @{@"ok": @YES, @"revision": since};
            usleep((useconds_t)(MIN(left, 0.1) * 1000000));
        }
    }
}

// Serialize the quota check with publication. A zero offset always requires a new name.
// Subsequent chunks can only extend the file at the exact acknowledged offset.
static NSDictionary *append(int root, NSString *name, off_t offset, NSData *bytes) {
    if (!validName(name) || !bytes) return failure(@"invalid");
    if (flock(root, LOCK_EX)) return failure(@"file");
    off_t total;
    NSArray *rows = scan(root, &total);
    if (!rows || (!offset && rows.count == entryLimit) || bytes.length > storeLimit - total)
        return failure(@"store");
    struct stat st;
    int fd = offset ? openFile(root, name, O_WRONLY | O_APPEND, &st)
                    : openat(root, name.UTF8String, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
    if (fd < 0) return failure(@"file");
    BOOL valid = !offset || st.st_size == offset;
    NSUInteger written = 0;
    while (valid && written < bytes.length) {
        ssize_t n = write(fd, (const char *)bytes.bytes + written, bytes.length - written);
        if (n <= 0) break;
        written += n;
    }
    if (written != bytes.length && valid) {
        if (offset) ftruncate(fd, offset);
        else unlinkat(root, name.UTF8String, 0);
    }
    close(fd);
    if (!valid || written != bytes.length) return failure(@"write");
    return @{@"ok": @YES, @"name": name, @"next": @(offset + written)};
}

NSDictionary *saveFile(int root, NSString *name, NSData *data) {
    return append(root, name, 0, data);
}

static NSDictionary *dispatchRequest(NSDictionary *req) {
    if (![req isKindOfClass:NSDictionary.class]) return failure(@"invalid");
    NSString *op = req[@"op"];
    if (![op isKindOfClass:NSString.class] || ![[GRANTS componentsSeparatedByString:@","] containsObject:op])
        return failure(@"forbidden");
    NSDictionary *fields = @{@"index": @"", @"watch": @"since timeoutMs", @"append": @"name offset data",
        @"read": @"name offset length", @"zip": @"names output", @"extract": @"name member output",
        @"thumbnail": @"name output pixels", @"pdf.create": @"text output",
        @"pdf.render": @"name output pixels page", @"classify": @"name"};
    NSArray *allowed = [fields[op] length] ? [fields[op] componentsSeparatedByString:@" "] : @[];
    for (NSString *field in req)
        if (![field isEqual:@"op"] && ![allowed containsObject:field]) return failure(@"invalid");
    if ((req[@"name"] && !validName(req[@"name"])) || (req[@"output"] && !validName(req[@"output"])))
        return failure(@"invalid");
    int root = openRoot();
    if (root < 0) return failure(@"store");
    NSDictionary *reply;
    if ([op isEqual:@"read"]) reply = readChunk(root, req);
    else if ([op isEqual:@"append"]) {
        NSString *data = req[@"data"];
        NSData *bytes = [data isKindOfClass:NSString.class] ? [[NSData alloc] initWithBase64EncodedString:data options:0] : nil;
        reply = (bytes.length && bytes.length <= chunkLimit && integer(req[@"offset"], 0, storeLimit))
            ? append(root, req[@"name"], [req[@"offset"] longLongValue], bytes) : failure(@"invalid");
    } else if ([op isEqual:@"index"]) reply = snapshot(root);
    else if ([op isEqual:@"watch"]) reply = watch(root, req);
    else if ([op isEqual:@"zip"]) reply = zipFiles(root, req);
    else if ([op isEqual:@"extract"]) reply = extractFile(root, req);
    else reply = media(root, req);
    close(root);
    return reply;
}

int main(void) {
    @autoreleasepool {
        umask(077);
        NSMutableData *input = [NSMutableData dataWithLength:MiB + 1];
        size_t n = fread(input.mutableBytes, 1, input.length, stdin);
        input.length = n;
        id request = n <= MiB && !ferror(stdin)
            ? [NSJSONSerialization JSONObjectWithData:input options:0 error:nil] : nil;
        NSDictionary *reply = dispatchRequest(request);
        NSData *json = [NSJSONSerialization dataWithJSONObject:reply options:NSJSONWritingWithoutEscapingSlashes error:nil];
        if (!json || json.length > MiB || fwrite(json.bytes, 1, json.length, stdout) != json.length) return 1;
        putchar('\n');
        return 0;
    }
}
