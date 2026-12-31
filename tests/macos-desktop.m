// Link the real host with -Dmain=CapHostMain and replace only the Blood receiver.
#undef main
#import "macos/Desktop.h"
#import <Quartz/Quartz.h>
#import <assert.h>

@interface CapDesktop (TestMenu)
- (NSMenu *)trayMenu;
- (void)runShortcut:(NSDictionary *)spec;
- (void)notificationClicked;
@property (readonly) NSTimer *timer;
@end

@interface RecordingApp : CapApp
@property (strong) NSMutableArray *events;
@property (copy) CapReply pendingTick;
@property (copy) NSString *opened;
@end

@implementation RecordingApp
- (void)open:(NSString *)identifier { self.opened = identifier; }
- (void)send:(enum cap_kind)kind from:(CapWindow *)window name:(NSString *)name
        json:(NSString *)json reply:(CapReply)reply {
    id value = [NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding]
        options:NSJSONReadingFragmentsAllowed error:nil];
    [self.events addObject:@[@(kind), window.identifier ?: @"", name, value]];
    if ([name isEqual:@"background"]) self.pendingTick = reply;
    else if (reply) reply(CapOK(nil));
}
@end

@interface RecordingWindow : CapWindow
@property (copy) NSString *power;
@end

@implementation RecordingWindow
- (void)receive:(NSString *)event json:(NSString *)json {
    assert([event isEqual:@"cap.presence.power"]);
    self.power = json;
}
@end

@interface TestDrag : NSObject
@property (strong) NSPasteboard *draggingPasteboard;
@end
@implementation TestDrag
- (NSDragOperation)draggingSourceOperationMask { return NSDragOperationCopy; }
@end

static void testInstance(void) {
    NSString *identifier = NSUUID.UUID.UUIDString;
    int first = CapClaimInstance(identifier);
    assert(first >= 0 && CapClaimInstance(identifier) < 0 && errno == EWOULDBLOCK);
    close(first);
    int next = CapClaimInstance(identifier);
    assert(next >= 0);
    close(next);
    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:
        [identifier stringByAppendingString:@".capillary.lock"]];
    assert(unlink(path.fileSystemRepresentation) == 0);
}

static void testBloodActivation(void) {
    cap_packet config;
    uint64_t session = cap_create(&config);
    assert(session);
    cap_release(&config);
    cap_packet result = cap_dispatch(session, CAP_ACTIVATED, "", "url", "\"notes://open/1\"");
    assert(result.data && strstr(result.data, "\"ok\":true"));
    cap_release(&result);
    cap_destroy(session);
}

static void testLifecycle(void) {
    RecordingApp *app = [RecordingApp new];
    app.events = [NSMutableArray array];
    app.windows = [NSMutableDictionary dictionary];
    app.config = @{@"windows": @[@{@"id": @"main", @"visible": @YES}],
                   @"menu": @[@{@"id": @"refresh", @"label": @"Refresh"}], @"quit_on_last_close": @NO};
    app.metadata = @{@"name": @"Probe", @"desktop": @{
        @"notifications": @YES, @"notificationClicks": @YES, @"powerEvents": @YES,
        @"background": @{@"intervalSeconds": @60}
    }};
    app.desktop = [[CapDesktop alloc] initWithApp:app];
    [app.desktop notificationClicked];
    assert(!app.events.count && !app.opened);
    [app.desktop start];
    assert(([app.events.firstObject isEqual:@[@(CAP_ACTIVATED), @"", @"notification", NSNull.null]]));
    NSTimer *timer = app.desktop.timer;
    [app.desktop start];
    assert(timer.isValid && timer.timeInterval == 60 && app.desktop.timer == timer);
    [timer fire];
    [timer fire];
    assert(app.events.count == 2 && app->budget.count == 1);
    assert(([app.events.lastObject isEqual:@[@(CAP_ACTIVATED), @"", @"background",
        @{@"intervalSeconds": @60, @"windowsOpen": @NO}]]));
    app.pendingTick(CapOK(nil));
    app.pendingTick = nil;
    assert(!app->budget.count);
    [app.desktop runShortcut:@{@"menu": @"refresh", @"background": @YES}];
    assert(!app.opened && ([app.events.lastObject isEqual:@[@(CAP_ACTIVATED), @"", @"shortcut", @"refresh"]]));
    [app.desktop notificationClicked];
    assert([app.opened isEqual:@"main"]);
    RecordingWindow *main = [RecordingWindow new], *panel = [RecordingWindow new];
    main.presenceGranted = YES;
    app.windows[@"main"] = main;
    app.windows[@"panel"] = panel;
    [timer fire];
    assert([app.events.lastObject[3][@"windowsOpen"] boolValue]);
    app.pendingTick(CapOK(nil));
    app.pendingTick = nil;
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    main.verification = [LAContext new]; // Never evaluate or request credentials.
    [center postNotificationName:NSWorkspaceWillSleepNotification object:nil];
    assert(!main.verification && [main.power isEqual:CapJSON(@"suspend")] && !panel.power);
    assert(([app.events.lastObject isEqual:@[@(CAP_ACTIVATED), @"", @"suspend", NSNull.null]]));
    main.verification = [LAContext new];
    [center postNotificationName:NSWorkspaceDidWakeNotification object:nil];
    assert(!main.verification && [main.power isEqual:CapJSON(@"resume")] && !panel.power);
    assert(([app.events.lastObject isEqual:@[@(CAP_ACTIVATED), @"", @"resume", NSNull.null]]));
    NSUInteger count = app.events.count;
    [app.desktop stop];
    [app.desktop stop];
    assert(!timer.isValid);
    [center postNotificationName:NSWorkspaceDidWakeNotification object:nil];
    [app.desktop notificationClicked];
    assert(app.events.count == count && !app->budget.count);

    app.desktop = [[CapDesktop alloc] initWithApp:app];
    [app.desktop notificationClicked];
    assert(app->budget.count == 1);
    [app.desktop stop];
    assert(app.events.count == count && !app->budget.count);

    app.metadata = @{@"desktop": @{@"notifications": @YES}};
    app.desktop = [[CapDesktop alloc] initWithApp:app];
    [app.desktop start];
    [app.desktop notificationClicked];
    [center postNotificationName:NSWorkspaceWillSleepNotification object:nil];
    assert(!app.desktop.timer && app.events.count == count);
    [app.desktop stop];
}

int main(void) {
    @autoreleasepool {
        testInstance();
        testBloodActivation();
        [NSApplication.sharedApplication setActivationPolicy:NSApplicationActivationPolicyProhibited];
        testLifecycle();
        RecordingApp *app = [RecordingApp new];
        app.metadata = @{@"name": @"Test", @"desktop": @{
            @"schemes": @[@"notes"], @"documents": @[@{@"extension": @"txt"}], @"drop": @YES,
            @"contextMenu": @[@"rename", @"unknown"], @"loginItem": @YES, @"notifications": @YES,
            @"tray": @{@"title": @"Test", @"items": @[@"rename"]}
        }};
        app.config = @{@"menu": @[@{@"id": @"rename", @"label": @"Rename"}]};
        app.events = [NSMutableArray array];
        app.desktop = [[CapDesktop alloc] initWithApp:app];
        NSMenu *file = [NSMenu new], *main = [NSMenu new];
        [main addItemWithTitle:@"About" action:nil keyEquivalent:@""];
        [app.desktop installWithAppMenu:main fileMenu:file];
        assert([main itemWithTitle:@"Open at Login"] && [file itemWithTitle:@"Import Files…"]);
        assert([file itemWithTitle:@"Quick Look"]);

        NSURL *document = [NSURL fileURLWithPath:@"/tmp/hello \"🍎\".TXT" isDirectory:NO];
        NSURL *other = [NSURL fileURLWithPath:@"/tmp/data.bin" isDirectory:NO];
        NSURL *link = [NSURL URLWithString:@"NOTES://open/1?label=hello%20there"];
        [app application:NSApp openURLs:@[link, document, other, [NSURL URLWithString:@"https://example.org/"]]];
        assert(!app.events.count && app->budget.count == 2);
        [app.desktop start];
        assert(!app->budget.count && app.events.count == 2);
        assert(([app.events[0] isEqual:@[@(CAP_ACTIVATED), @"", @"url", link.absoluteString]]));
        assert(([app.events[1] isEqual:@[@(CAP_ACTIVATED), @"", @"files", @[document.path]]]));
        assert(![app.desktop openURLs:@[other] fromDrop:nil]);

        CapWindow *target = [CapWindow new];
        target.app = app;
        target.identifier = @"panel";
        app.windows = [@{@"panel": target} mutableCopy];
        target.window = [[CapDesktopWindow alloc] initWithContentRect:NSMakeRect(0, 0, 480, 320)
            styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
        target.window.delegate = target;
        id<QLPreviewPanelDataSource> source = (id)target.window;
        assert([source numberOfPreviewItemsInPreviewPanel:nil] == 1);
        assert([[[source previewPanel:nil previewItemAtIndex:0] previewItemURL] isEqual:document]);

        CapDesktopView *view = [[CapDesktopView alloc] initWithFrame:NSMakeRect(0, 0, 480, 320)
            configuration:[WKWebViewConfiguration new]];
        view.owner = target;
        target.window.contentView = view;
        NSMenu *menu = [NSMenu new];
        [menu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@""];
        [view willOpenMenu:menu withEvent:[NSEvent mouseEventWithType:NSEventTypeRightMouseDown
            location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:target.window.windowNumber
            context:nil eventNumber:1 clickCount:1 pressure:0]];
        assert(menu.numberOfItems == 3 && [menu itemAtIndex:1].separatorItem);
        [menu performActionForItemAtIndex:2];
        assert(([app.events.lastObject isEqual:@[@(CAP_MENU), @"panel", @"rename", NSNull.null]]));
        NSMenu *tray = [app.desktop trayMenu];
        assert(!tray.numberOfItems);
        [tray.delegate menuNeedsUpdate:tray];
        assert([tray itemWithTitle:@"Show Test"] && [tray itemWithTitle:@"Quit Test"]);
        NSInteger items = tray.numberOfItems;
        [tray.delegate menuNeedsUpdate:tray];
        assert(tray.numberOfItems == items);
        [tray performActionForItemAtIndex:[tray indexOfItemWithTitle:@"Rename"]];
        assert(app.events.count == 4 && [app.events.lastObject isEqual:app.events[2]]);

        TestDrag *drag = [TestDrag new];
        drag.draggingPasteboard = NSPasteboard.pasteboardWithUniqueName;
        assert(([drag.draggingPasteboard writeObjects:@[document, other]]));
        assert([view draggingEntered:(id)drag] == NSDragOperationCopy);
        assert([view performDragOperation:(id)drag]);
        assert(([app.events.lastObject isEqual:@[@(CAP_ACTIVATED), @"panel", @"drop", @[document.path, other.path]]]));
        assert([source numberOfPreviewItemsInPreviewPanel:nil] == 1);
        assert(![app.desktop openURLs:@[link] fromDrop:target]);
        [app.windows removeAllObjects];
        assert(![view performDragOperation:(id)drag]);
        [drag.draggingPasteboard releaseGlobally];

        NSDictionary *op = @{@"method": @"cap.notifications.show", @"key": @"Test", @"text": @"No real alerts"};
        [target performNative:op reply:^(NSString *json) { assert([json isEqual:CapOK(nil)]); }];
        [app.desktop stop];
        app.metadata = @{};
        app.desktop = [[CapDesktop alloc] initWithApp:app];
        app.windows[@"panel"] = target;
        assert((![app.desktop openURLs:@[link, document] fromDrop:nil]));
        assert(![app.desktop openURLs:@[document] fromDrop:target]);
        [target performNative:op reply:^(NSString *json) { assert([json containsString:@"forbidden"]); }];
        assert(app.events.count == 5 && !app->budget.count);
        puts("macOS desktop integration tests passed");
    }
    return 0;
}
