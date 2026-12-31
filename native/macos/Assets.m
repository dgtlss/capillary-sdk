#import "Desktop.h"
#if CAP_BUFFERS
#include "buffer.h"
#endif

NSString *CapAssetPath(NSURL *url) {
    NSURLComponents *c = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (![c.scheme isEqual:@"capillary"] || ![c.host isEqual:@"app"] || c.user || c.password || c.port ||
        ![c.path hasPrefix:@"/"] || [c.path containsString:@"\0"]) return nil;
    return [c.path substringFromIndex:1];
}

@implementation CapAssets {
    NSString *_root;
    NSHashTable *_active;
}

- (instancetype)initWithRoot:(NSString *)root {
    if ((self = [super init])) {
        _root = [root copy];
        _active = [NSHashTable hashTableWithOptions:NSPointerFunctionsObjectPointerPersonality];
    }
    return self;
}

- (void)webView:(WKWebView *)view startURLSchemeTask:(id<WKURLSchemeTask>)task {
    NSURL *url = task.request.URL;
    NSString *relative = CapAssetPath(url);
    if (!relative || ![task.request.HTTPMethod isEqual:@"GET"]) {
        [task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorNoPermissionsToReadFile userInfo:nil]];
        return;
    }
#if CAP_BUFFERS
    BOOL binary = [relative hasPrefix:@CAP_BUFFER_PREFIX];
    CapWindow *owner = [view.navigationDelegate isKindOfClass:CapWindow.class] ? (CapWindow *)view.navigationDelegate : nil;
    NSString *window = owner.view == view ? owner.identifier : nil;
#endif
    [_active addObject:task];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        size_t size = 0;
        NSData *data = nil;
#if CAP_BUFFERS
        if (binary) {
            cap_buffer *reader = cap_buffer_open(NSBundle.mainBundle.resourcePath.fileSystemRepresentation,
                                                 window.UTF8String, relative.UTF8String);
            if (reader) {
                size = reader->size;
                data = [[NSData alloc] initWithBytesNoCopy:(void *)reader->data length:size
                                       deallocator:^(void *bytes, NSUInteger length) { cap_buffer_close(reader); }];
            }
        } else
#endif
        {
            char *bytes = cap_read_asset(self->_root.fileSystemRepresentation, relative.UTF8String, &size);
            if (bytes) data = [NSData dataWithBytesNoCopy:bytes length:size freeWhenDone:YES];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (![self->_active containsObject:task]) return;
            [self->_active removeObject:task];
            if (!data) {
                [task didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorFileDoesNotExist userInfo:nil]];
                return;
            }
            NSString *type = @(cap_mime(relative.UTF8String));
#if CAP_BUFFERS
            if (binary) type = @"application/octet-stream";
#endif
            if ([type hasPrefix:@"text/"]) type = [type stringByAppendingString:@"; charset=utf-8"];
            NSDictionary *headers = @{
                @"Content-Type": type, @"Content-Length": @(size).stringValue,
                @"Content-Security-Policy": @CAP_CSP, @"X-Content-Type-Options": @"nosniff",
                @"Cache-Control": @"no-store", @"Referrer-Policy": @"no-referrer"
            };
            [task didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:url statusCode:200
                                                               HTTPVersion:@"HTTP/1.1" headerFields:headers]];
            [task didReceiveData:data];
            [task didFinish];
        });
    });
}

- (void)webView:(WKWebView *)view stopURLSchemeTask:(id<WKURLSchemeTask>)task {
    [_active removeObject:task];
}
@end
