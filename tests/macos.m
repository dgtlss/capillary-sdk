// Compiled only by "capillary smoke". No test hooks are linked into releases.
#import "macos/Desktop.h"
#import <time.h>

static uint64_t launch;
__attribute__((constructor)) static void markStart(void) { launch = clock_gettime_nsec_np(CLOCK_UPTIME_RAW); }

void CapTestFailure(NSString *message) {
    fprintf(stderr, "WebKit smoke failed: %s\n", message.UTF8String);
    exit(1);
}

static void finish(CapWindow *w, NSDictionary *report) {
    NSString *folder = NSProcessInfo.processInfo.environment[@"CAP_TEST_DIR"];
    NSString *path = [folder stringByAppendingPathComponent:@"result.json"];
    if (![CapJSON(report) writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil])
        CapTestFailure(@"Could not record smoke result.");
    [NSApp terminate:nil];
}

static NSNumber *elapsed(uint64_t start, uint64_t end) {
    return @((end - start) / 1000000.0);
}

void CapTestReady(CapWindow *window) {
    uint64_t ready = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    static BOOL ran = NO;
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    if (ran || ![window.identifier isEqual:env[@"CAP_TEST_WINDOW"]]) return;
    ran = YES;
    CapApp *app = window.app;
    NSDictionary *phases = @{
        @"earlyInit": elapsed(launch, app.stateStart),
        @"state": elapsed(app.stateStart, app.stateEnd),
        @"appKit": elapsed(app.stateEnd, window.webviewStart),
        @"webview": elapsed(window.webviewStart, window.loadRequested),
        @"window": elapsed(window.loadRequested, window.windowBuilt),
        @"navigation": elapsed(window.windowBuilt, ready),
    };
    NSString *body = [NSString stringWithContentsOfFile:env[@"CAP_TEST_SCRIPT"] encoding:NSUTF8StringEncoding error:nil];
    if (!body) CapTestFailure(@"Could not read smoke script.");
    [window.view callAsyncJavaScript:body arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:^(id result, NSError *error) {
            if (error) { CapTestFailure(error.userInfo.description); return; }
            NSDictionary *report = @{@"platform": @"macos", @"readyMs": elapsed(launch, ready), @"phasesMs": phases,
                                     @"result": result ?: NSNull.null, @"windows": window.app.windows.allKeys};
            if (!env[@"CAP_TEST_SNAPSHOT"]) { finish(window, report); return; }
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 150 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
                [window.view takeSnapshotWithConfiguration:nil completionHandler:^(NSImage *image, NSError *error) {
                    if (!image) { CapTestFailure(error.localizedDescription); return; }
                    NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
                    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                    if (![png writeToFile:env[@"CAP_TEST_SNAPSHOT"] atomically:YES]) CapTestFailure(@"Could not save snapshot.");
                    finish(window, report);
                }];
            });
        }];
}

@interface CapTestDriver : NSObject <WKScriptMessageHandlerWithReply>
@property (weak) CapWindow *owner;
@end

@implementation CapTestDriver
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    NSArray *args = [message.body isKindOfClass:NSArray.class] ? message.body : nil;
    NSUInteger expected = 3;
#if CAP_HYBRID
    if ([args.firstObject isEqual:@"control"]) expected = 4;
#endif
    if (!message.frameInfo.isMainFrame || message.webView != self.owner.view || args.count != expected) {
        reply(nil, @"Invalid test command.");
        return;
    }
    for (id value in args) if (![value isKindOfClass:NSString.class]) { reply(nil, @"Expected strings."); return; }
    NSString *operation = args[0], *identifier = args[1], *selector = args[2];
    if ([operation isEqual:@"shortcut"]) {
        if (identifier.length != 1 || [identifier characterAtIndex:0] < 'a' || [identifier characterAtIndex:0] > 'z') {
            reply(nil, @"Expected a lowercase shortcut letter.");
            return;
        }
        BOOL shift = [selector isEqual:@"shift"];
        NSString *key = shift ? identifier.uppercaseString : identifier;
        NSEvent *event = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
            modifierFlags:NSEventModifierFlagCommand | (shift ? NSEventModifierFlagShift : 0)
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:self.owner.window.windowNumber
            context:nil characters:key charactersIgnoringModifiers:key isARepeat:NO keyCode:0];
        if ([NSApp.mainMenu performKeyEquivalent:event]) reply(@"", nil);
        else reply(nil, @"Shortcut was not handled.");
        return;
    }
    if ([operation isEqual:@"menu"]) {
        for (NSMenuItem *group in NSApp.mainMenu.itemArray) {
            for (NSMenuItem *item in group.submenu.itemArray) {
                if ([item.representedObject isEqual:identifier]) {
                    [item.menu performActionForItemAtIndex:[item.menu indexOfItem:item]];
                    reply(@"", nil);
                    return;
                }
            }
        }
        reply(nil, @"Unknown menu item.");
        return;
    }
    CapWindow *target = self.owner.app.windows[identifier];
    if (!target || !target.ready) { reply(nil, @"Window is not ready."); return; }
#if CAP_HYBRID
    if ([operation isEqual:@"controlValue"]) {
        NSString *value = [target.hybrid valueForControl:selector];
        reply(value, value ? nil : @"Unknown control.");
        return;
    }
    if ([operation isEqual:@"control"]) {
        if ([target.hybrid activateControl:selector value:args[3]]) reply(@"", nil);
        else reply(nil, @"Unknown or disabled control, or invalid value.");
        return;
    }
#endif
    if ([operation isEqual:@"useTestFile"]) {
        target.useTestFile = YES;
        reply(@"", nil);
        return;
    }
    if ([operation isEqual:@"cancelDialog"]) {
        NSSavePanel *panel = target.filePanel;
        if (panel) [panel cancel:nil];
        reply(panel ? @"1" : @"0", nil);
        return;
    }
    if ([operation isEqual:@"answer"]) {
        NSAlert *alert = target.messagePanel;
        NSUInteger button = [selector isEqual:@"accept"] ? 0 : 1;
        if (!alert || !alert.window.sheetParent || alert.buttons.count <= button) { reply(@"0", nil); return; }
        [alert.buttons[button] performClick:nil];
        reply(@"1", nil);
        return;
    }
    if ([operation isEqual:@"title"]) { reply(target.window.title, nil); return; }
    if ([operation isEqual:@"size"]) {
        NSSize size = target.view.bounds.size;
        reply(CapJSON(@{@"width": @(size.width), @"height": @(size.height)}), nil);
        return;
    }
    if ([operation isEqual:@"close"] && target != self.owner) { [target.window close]; reply(@"", nil); return; }
    if (![operation isEqual:@"click"] && ![operation isEqual:@"read"]) { reply(nil, @"Unknown test command."); return; }
    [target.view callAsyncJavaScript:
        @"const element = document.querySelector(selector); if (!element) throw Error('Missing element');"
         "if (operation === 'click') { element.click(); return ''; } return String(element.value ?? element.textContent);"
        arguments:@{@"selector": selector, @"operation": operation} inFrame:nil
        inContentWorld:WKContentWorld.pageWorld completionHandler:^(id value, NSError *error) {
            reply(value, error.localizedDescription);
        }];
}
@end

void CapTestInstall(WKUserContentController *controller, CapWindow *window) {
    CapTestDriver *driver = [CapTestDriver new];
    driver.owner = window;
    [controller addScriptMessageHandlerWithReply:driver contentWorld:WKContentWorld.pageWorld name:@"capillaryTest"];
}
