// Run a real cap.process.run round trip, including the host's restricted environment,
// JSON envelope, allowlist, socket exchange and timeout.
#import "../native/macos/Services.m"
#import <assert.h>

NSString *CapJSON(id value) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:nil];
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}
NSString *CapOK(id value) { return CapJSON(@{@"ok": @YES, @"value": value}); }
NSString *CapError(NSString *code, NSString *message) {
    return CapJSON(@{@"ok": @NO, @"error": code, @"message": message});
}

static NSDictionary *run(NSArray *grants, NSDictionary *request) {
    NSString *text = CapJSON(@{@"name": @"cap-servicekit", @"input": request});
    NSString *result = CapService(@{@"method": @"cap.process.run", @"text": text},
        @{@"id": @"dev.capillary.testkit", @"services": @{@"process": grants}});
    return [NSJSONSerialization JSONObjectWithData:[result dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
}

int main(void) {
    @autoreleasepool {
        NSArray *grants = @[@"cap-servicekit"];
        NSDictionary *write = @{@"op": @"append", @"name": @"fixture", @"offset": @0, @"data": @"YWJj"};
        assert([run(@[], write)[@"error"] isEqual:@"forbidden"]);
        assert([run(grants, write)[@"value"][@"next"] isEqual:@3]);
        NSDictionary *read = run(grants, @{@"op": @"read", @"name": @"fixture"});
        assert([read[@"value"][@"data"] isEqual:@"YWJj"]);
        assert([run(grants, @{@"op": @"shell"})[@"value"][@"error"] isEqual:@"forbidden"]);
    }
    return 0;
}
