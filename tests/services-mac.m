// Exercise the worker directly, including HTTP via a local NSURLProtocol fixture.
#import "../native/macos/Services.m"
#import <assert.h>

#if !CAP_TEST
#error Run via tests/services-mac.sh in a disposable directory.
#endif

NSString *CapJSON(id value) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingFragmentsAllowed error:nil];
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}
NSString *CapOK(id value) { return CapJSON(@{@"ok": @YES, @"value": value ?: NSNull.null}); }
NSString *CapError(NSString *code, NSString *message) {
    return CapJSON(@{@"ok": @NO, @"error": @{@"code": code, @"message": message}});
}

static NSDictionary *metadata;
static NSDictionary *decode(NSString *reply) {
    NSDictionary *result = [NSJSONSerialization JSONObjectWithData:[reply dataUsingEncoding:NSUTF8StringEncoding]
                                                           options:0 error:nil];
    assert(result[@"ok"]);
    return result;
}
static id call(NSString *method, NSDictionary *args, BOOL success) {
    NSDictionary *reply = decode(CapService(@{@"method": method, @"text": CapJSON(args)}, metadata));
    if ([reply[@"ok"] boolValue] != success) {
        NSLog(@"Unexpected %@ result %@", method, reply);
        abort();
    }
    return reply[@"value"];
}

static void checkFiles(void) {
    NSDictionary *file = @{@"path": @"docs/café.txt", @"text": @"hello 🌍"};
    assert(call(@"cap.fs.read", file, YES) == NSNull.null);
    assert(call(@"cap.fs.write", file, YES) == NSNull.null);
    assert([call(@"cap.fs.read", file, YES) isEqual:file[@"text"]]);
    assert([call(@"cap.fs.stat", file, YES) longLongValue] > 1600000000000);
    assert([call(@"cap.fs.list", @{@"path": @""}, YES) isEqual:@[@"docs"]]);
    assert([call(@"cap.fs.list", @{@"path": @"docs"}, YES) isEqual:@[@"café.txt"]]);
    for (NSString *path in @[@"../secret", @"/tmp", @"docs/..", @"docs/./x", @"x//y", @"x\\y", @"foo\0bar"])
        call(@"cap.fs.write", @{@"path": path, @"text": @"no"}, NO);
    NSString *root = [appRoot(metadata[@"id"]) stringByAppendingPathComponent:@"Files"];
    assert(!symlink("docs", [root stringByAppendingPathComponent:@"link"].fileSystemRepresentation));
    assert(!symlink("docs/café.txt", [root stringByAppendingPathComponent:@"alias"].fileSystemRepresentation));
    for (NSString *method in @[@"cap.fs.read", @"cap.fs.write", @"cap.fs.stat", @"cap.fs.remove"]) {
        call(method, @{@"path": @"link/café.txt", @"text": @"no"}, NO);
        call(method, @{@"path": @"alias", @"text": @"no"}, NO);
    }
    call(@"cap.fs.list", @{@"path": @"link"}, NO);
    assert([call(@"cap.fs.read", file, YES) isEqual:file[@"text"]]);
    call(@"cap.fs.remove", file, YES);
    assert(call(@"cap.fs.stat", file, YES) == NSNull.null);
    call(@"cap.fs.remove", file, YES);
}

static id sql(NSString *statement, NSArray *params, BOOL success) {
    return call(@"cap.sqlite.query", @{@"sql": statement, @"params": params}, success);
}

static void checkDatabase(void) {
    assert([sql(@"CREATE TABLE notes(text, price, flag, empty)", @[], YES) isEqual:@[]]);
    NSString *text = @"x'; DROP TABLE notes; --";
    sql(@"INSERT INTO notes VALUES (?, ?, ?, ?)", @[text, @1.25, @YES, NSNull.null], YES);
    sql(@"DELETE FROM notes; INSERT INTO notes VALUES(1,2,3,4)", @[], NO);
    NSDictionary *row = @{@"text": text, @"price": @1.25, @"flag": @1, @"empty": NSNull.null};
    assert([sql(@"SELECT * FROM notes;", @[], YES) isEqual:@[row]]);
    for (NSString *bad in @[@"ATTACH DATABASE ':memory:' AS other", @"PRAGMA user_version",
                            @"SELECT 1; SELECT 2", @"SELECT 1\0; SELECT 2", @"SELECT ?", @"SELECT 1e999",
                            @"SELECT randomblob(3)", @"SELECT 1 AS x, 2 AS x", @"SELECT load_extension('bad')"])
        sql(bad, @[], NO);
    sql(@"SELECT ?", @[@[]], NO);
    sql(@"SELECT 1", @[@1], NO);
    NSString *outside = [appRoot(metadata[@"id"]) stringByAppendingPathComponent:@"copy.db"];
    sql(@"VACUUM INTO ?", @[outside], NO);
    assert(![NSFileManager.defaultManager fileExistsAtPath:outside]);
    NSString *sidecar = [appRoot(metadata[@"id"]) stringByAppendingPathComponent:@"Data.sqlite-wal"];
    assert(!symlink("copy.db", sidecar.fileSystemRepresentation));
    sql(@"SELECT * FROM notes", @[], NO);
    assert(!unlink(sidecar.fileSystemRepresentation));
}

static void checkSecure(void) {
    NSDictionary *secret = @{@"key": @"token", @"value": @"123"};
    assert(call(@"cap.secure.get", secret, YES) == NSNull.null);
    call(@"cap.secure.set", secret, YES);
    NSDictionary *original = metadata;
    metadata = @{@"id": @"dev.test.other", @"services": original[@"services"]};
    assert(call(@"cap.secure.get", secret, YES) == NSNull.null);
    sql(@"SELECT * FROM notes", @[], NO);
    metadata = original;
    assert([call(@"cap.secure.get", secret, YES) isEqual:@"123"]);
    call(@"cap.secure.set", @{@"key": @"token", @"value": @""}, YES);
    assert([call(@"cap.secure.get", secret, YES) isEqual:@""]);
    call(@"cap.secure.remove", secret, YES);
    assert(call(@"cap.secure.get", secret, YES) == NSNull.null);
    call(@"cap.secure.set", @{@"key": @"missing"}, NO);
}

@interface Fixture : NSURLProtocol
@end
@implementation Fixture
+ (BOOL)canInitWithRequest:(NSURLRequest *)request { return YES; }
+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request { return request; }
- (void)stopLoading {}
- (void)startLoading {
    NSURL *url = self.request.URL;
    assert([url.host isEqual:@"allowed.test"]);
    if ([self.request.HTTPMethod isEqual:@"POST"]) {
        NSString *type = [url.path isEqual:@"/json"] ? @"application/json" : @"text/plain";
        assert([[self.request valueForHTTPHeaderField:@"Content-Type"] hasPrefix:type]);
    }
    NSHTTPURLResponse *response = [[NSHTTPURLResponse alloc] initWithURL:url statusCode:201
                                                            HTTPVersion:@"HTTP/1.1" headerFields:nil];
    [self.client URLProtocol:self didReceiveResponse:response cacheStoragePolicy:NSURLCacheStorageNotAllowed];
    NSData *chunk = [@"hello" dataUsingEncoding:NSUTF8StringEncoding];
    if ([url.path isEqual:@"/large"]) chunk = [NSMutableData dataWithLength:CAP_TEXT_LIMIT];
    if ([url.path isEqual:@"/binary"]) chunk = [NSData dataWithBytes:"\xff" length:1];
    [self.client URLProtocol:self didLoadData:chunk];
    [self.client URLProtocol:self didLoadData:chunk];
    [self.client URLProtocolDidFinishLoading:self];
}
@end

static void checkHTTP(void) {
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.protocolClasses = @[Fixture.class];
    NSArray *hosts = @[@"allowed.test"];
    for (NSString *url in @[@"http://allowed.test", @"https://sub.allowed.test", @"https://allowed.test.evil",
                            @"https://allowed.test:99999", @"https://allowed.test:0",
                            @"https://allowed.test@evil.test", @"https://user@allowed.test", @"file:///tmp"])
        assert(![decode(request(@{@"url": url, @"method": @"GET"}, hosts, config))[@"ok"] boolValue]);
    call(@"cap.http.request", @{@"url": @"https://allowed.test", @"method": @"DELETE"}, NO);
    NSDictionary *post = @{@"url": @"https://allowed.test/ok", @"method": @"POST", @"body": @"test"};
    NSDictionary *json = @{@"url": @"https://allowed.test/json", @"method": @"POST",
                           @"contentType": @"application/json", @"body": @"{}"};
    assert([decode(request(json, hosts, config))[@"ok"] boolValue]);
    NSDictionary *value = decode(request(post, hosts, config))[@"value"];
    assert([value[@"body"] isEqual:@"hellohello"] && [value[@"status"] isEqual:@201]);
    for (NSString *path in @[@"large", @"binary"]) {
        NSString *url = [@"https://allowed.test/" stringByAppendingString:path];
        NSDictionary *args = @{@"url": url, @"method": @"GET"};
        assert(![decode(request(args, hosts, config))[@"ok"] boolValue]);
    }
    __block BOOL blocked = NO;
    NSURL *url = [NSURL URLWithString:@"https://allowed.test"];
    NSURLSession *session = [NSURLSession sessionWithConfiguration:config];
    NSHTTPURLResponse *response = [[NSHTTPURLResponse alloc] initWithURL:url statusCode:302
                                                            HTTPVersion:@"HTTP/1.1" headerFields:nil];
    [[CapHTTP new] URLSession:session task:[session dataTaskWithURL:url] willPerformHTTPRedirection:response
                   newRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"https://other.test"]]
            completionHandler:^(NSURLRequest *redirect) { blocked = !redirect; }];
    [session invalidateAndCancel];
    assert(blocked);
}

static int helper(void) {
    NSData *data = NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
    id input = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil];
    if ([input isEqual:@"sleep"]) sleep(20);
    if ([input isEqual:@"bad"]) { puts("no"); return 0; }
    if ([input isEqual:@"exit"]) return 3;
    if ([input isEqual:@"large"]) data = [NSMutableData dataWithLength:CAP_TEXT_LIMIT + 1];
    [NSFileHandle.fileHandleWithStandardOutput writeData:data];
    return 0;
}

static void checkProcess(void) {
    for (NSString *name in @[@"Services", @"../helper", @"link", @"other"])
        call(@"cap.process.run", @{@"name": name, @"input": @1}, NO);
    NSString *big = [@"x" stringByPaddingToLength:500000 withString:@"x" startingAtIndex:0];
    for (id input in @[@{@"hello": @"world"}, NSNull.null, @3, big]) {
        NSDictionary *args = @{@"name": @"helper", @"input": input};
        assert([call(@"cap.process.run", args, YES) isEqual:input]);
    }
    double start = NSProcessInfo.processInfo.systemUptime;
    for (id input in @[@"exit", @"bad", @"large", @"sleep"])
        call(@"cap.process.run", @{@"name": @"helper", @"input": input}, NO);
    assert(NSProcessInfo.processInfo.systemUptime - start < 10);
}

int main(int argc, char **argv) {
    @autoreleasepool {
        if ([[NSString stringWithUTF8String:argv[0]].lastPathComponent isEqual:@"helper"]) return helper();
        metadata = @{@"id": @"dev.test.services"};
        call(@"cap.fs.list", @{@"path": @""}, NO);
        metadata = @{@"id": @"dev.test.services", @"services": @{@"fs": @1, @"secure": @"true"}};
        call(@"cap.fs.list", @{@"path": @""}, NO);
        call(@"cap.secure.get", @{@"key": @"token"}, NO);
        metadata = @{@"id": @"dev.test.services", @"services": @{
            @"fs": @YES, @"secure": @YES, @"sqlite": @YES, @"http": @[@"allowed.test"],
            @"process": @[@"Services", @"helper", @"link", @"../helper"]}};
        call(@"cap.fs.unknown", @{}, NO);
        assert(![decode(CapService(@{@"method": @"cap.fs.list", @"text": @"[]"}, metadata))[@"ok"] boolValue]);
        checkFiles();
        checkDatabase();
        checkSecure();
        checkHTTP();
        checkProcess();
        puts("macOS service checks passed.");
    }
    return 0;
}
