#if CAP_DESKTOP
#import "Desktop.h"
#import <Carbon/Carbon.h>
#import <Quartz/Quartz.h>
#import <ServiceManagement/ServiceManagement.h>
#import <UserNotifications/UserNotifications.h>
#import <fcntl.h>
#import <sys/file.h>

int CapClaimInstance(NSString *identifier) {
    // Launch Services normally routes opens to the running app. Cover direct
    // executable launches as well. Never unlink the lock inode while in use.
    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:
        [identifier stringByAppendingString:@".capillary.lock"]];
    int fd = open(path.fileSystemRepresentation, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0 || flock(fd, LOCK_EX | LOCK_NB) == 0) return fd;
    int reason = errno;
    close(fd);
    errno = reason;
    return -1;
}

void CapNotify(NSString *title, NSString *body) {
#if !CAP_TEST
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL allowed, NSError *error) {
        if (!allowed) {
            fprintf(stderr, "Capillary: notification permission unavailable.\n");
            return;
        }
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = title;
        content.body = body;
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:NSUUID.UUID.UUIDString
                                                                             content:content trigger:nil];
        [center addNotificationRequest:request withCompletionHandler:^(NSError *failure) {
            if (failure) fprintf(stderr, "Capillary: notification delivery failed (%ld).\n", (long)failure.code);
        }];
    }];
#endif
}

@interface CapDesktop () <UNUserNotificationCenterDelegate, NSMenuItemValidation, NSMenuDelegate>
@property (weak) CapApp *app;
@property (strong) NSDictionary *options;
@property (strong) NSMutableArray<dispatch_block_t> *pending;
@property (strong) NSStatusItem *tray;
@property (strong) NSArray<NSURL *> *preview;
@property (strong) NSMutableArray<NSValue *> *hotKeys;
@property EventHandlerRef handler;
@property (strong) NSTimer *timer;
@property BOOL tickPending;
@property BOOL stopped;
@end

@implementation CapDesktop

- (instancetype)initWithApp:(CapApp *)app {
    if (!(self = [super init])) return nil;
    _app = app;
    _options = app.metadata[@"desktop"];
    _pending = [NSMutableArray array];
    return self;
}

// Open events can arrive before applicationDidFinishLaunching. Apply the same
// bounded queue as IPC and send only after Blood receives Started.
- (BOOL)activate:(NSString *)name data:(id)value from:(CapWindow *)window {
    CapApp *app = self.app;
    NSString *json = CapJSON(value);
    NSUInteger bytes = [json lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    if (!app || app.terminating || self.stopped || !bytes || !cap_reserve(&app->budget, bytes)) return NO;
    BOOL tick = [name isEqual:@"background"];
    if (tick) self.tickPending = YES;
    dispatch_block_t submit = ^{
        if (self.stopped) { cap_complete(&app->budget, bytes); return; }
        [app send:CAP_ACTIVATED from:window name:name json:json reply:^(NSString *response) {
            cap_complete(&app->budget, bytes);
            if (tick) self.tickPending = NO;
        }];
    };
    if (self.pending) [self.pending addObject:submit];
    else submit();
    return YES;
}

- (BOOL)openURLs:(NSArray<NSURL *> *)urls fromDrop:(CapWindow *)window {
    if (window && (![self.options[@"drop"] boolValue] || self.app.windows[window.identifier] != window)) return NO;
    NSMutableArray *paths = [NSMutableArray array], *preview = [NSMutableArray array];
    NSUInteger bytes = 0;
    BOOL accepted = NO;
    for (NSURL *url in urls) {
        if (!url.isFileURL) {
            if (!window && [self.options[@"schemes"] containsObject:url.scheme.lowercaseString] &&
                url.absoluteString.length <= CAP_MAX_REQUEST) {
                accepted |= [self activate:@"url" data:url.absoluteString from:nil];
            }
            continue;
        }
        NSString *path = url.path;
        if ((url.host.length && ![url.host.lowercaseString isEqual:@"localhost"]) ||
            !path.isAbsolutePath || [path containsString:@"\0"]) continue;
        BOOL document = NO;
        for (NSDictionary *spec in self.options[@"documents"]) {
            if ([path.pathExtension caseInsensitiveCompare:spec[@"extension"]] == NSOrderedSame) {
                document = YES;
                break;
            }
        }
        if (!document && !window) continue;
        bytes += [path lengthOfBytesUsingEncoding:NSUTF8StringEncoding] + 3;
        if (bytes > CAP_MAX_REQUEST) return accepted;
        [paths addObject:path];
        if (document) [preview addObject:[NSURL fileURLWithPath:path isDirectory:NO]];
    }
    if (paths.count && [self activate:window ? @"drop" : @"files" data:paths from:window]) {
        self.preview = preview;
        if ([QLPreviewPanel sharedPreviewPanelExists] && QLPreviewPanel.sharedPreviewPanel.visible) {
            if (preview.count) [QLPreviewPanel.sharedPreviewPanel reloadData];
            else [QLPreviewPanel.sharedPreviewPanel orderOut:nil];
        }
        accepted = YES;
    }
    return accepted;
}

- (void)showApp:(id)sender {
    if (self.stopped || self.app.terminating) return;
#if !CAP_TEST
    [NSApp activate];
#endif
    for (NSDictionary *spec in self.app.config[@"windows"]) {
        if ([spec[@"visible"] boolValue]) { [self.app open:spec[@"id"]]; break; }
    }
}

- (void)runCommand:(NSMenuItem *)item {
    if (!self.app.windows.count) [self showApp:nil];
    [self.app menuAction:item];
}

- (NSMenuItem *)command:(NSString *)identifier target:(id)target action:(SEL)action {
    for (NSDictionary *spec in self.app.config[@"menu"]) {
        if (![spec[@"id"] isEqual:identifier]) continue;
        NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:spec[@"label"] action:action keyEquivalent:@""];
        item.representedObject = identifier;
        item.target = target;
        return item;
    }
    return nil;
}

- (void)installWithAppMenu:(NSMenu *)appMenu fileMenu:(NSMenu *)file {
    if ([self.options[@"loginItem"] boolValue]) {
        [appMenu insertItemWithTitle:@"Open at Login" action:@selector(toggleLogin:) keyEquivalent:@"" atIndex:1].target = self;
    }
    if ([self.options[@"drop"] boolValue]) {
        [file addItemWithTitle:@"Import Files…" action:@selector(importFiles:) keyEquivalent:@""].target = self;
    }
    if ([self.options[@"documents"] count]) {
        [file addItemWithTitle:@"Quick Look" action:@selector(togglePreview:) keyEquivalent:@""].target = self;
    }
}

- (void)importFiles:(id)sender {
    CapWindow *window = (CapWindow *)NSApp.mainWindow.delegate;
    if (![window isKindOfClass:CapWindow.class] || window.window.attachedSheet) return;
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.allowsMultipleSelection = YES;
    panel.prompt = @"Import";
    window.filePanel = panel;
    [panel beginSheetModalForWindow:window.window completionHandler:^(NSModalResponse response) {
        window.filePanel = nil;
        if (response == NSModalResponseOK) [self openURLs:panel.URLs fromDrop:window];
    }];
}

- (void)togglePreview:(id)sender {
    QLPreviewPanel *panel = QLPreviewPanel.sharedPreviewPanel;
    if (panel.visible) [panel orderOut:nil];
    else if (self.preview.count) [panel makeKeyAndOrderFront:nil];
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action == @selector(toggleLogin:)) {
        SMAppServiceStatus status = SMAppService.mainAppService.status;
        item.state = status == SMAppServiceStatusEnabled ? NSControlStateValueOn :
            status == SMAppServiceStatusRequiresApproval ? NSControlStateValueMixed : NSControlStateValueOff;
    }
    if (item.action == @selector(togglePreview:)) return self.preview.count && [NSApp.mainWindow isKindOfClass:CapDesktopWindow.class];
    if (item.action == @selector(importFiles:))
        return [NSApp.mainWindow.delegate isKindOfClass:CapWindow.class] && !NSApp.mainWindow.attachedSheet;
    return YES;
}

- (void)toggleLogin:(NSMenuItem *)item {
#if !CAP_TEST
    SMAppService *service = SMAppService.mainAppService;
    NSError *error = nil;
    BOOL enabled = service.status == SMAppServiceStatusEnabled || service.status == SMAppServiceStatusRequiresApproval;
    BOOL ok = enabled ? [service unregisterAndReturnError:&error] : [service registerAndReturnError:&error];
    if (!ok && error) [NSApp presentError:error];
    else if (!enabled && service.status == SMAppServiceStatusRequiresApproval) [SMAppService openSystemSettingsLoginItems];
    [self validateMenuItem:item];
#endif
}

- (NSMenu *)trayMenu {
    NSMenu *menu = [NSMenu new];
    menu.delegate = self;
    return menu;
}

// Register the status item at launch, resolve its commands on first use.
- (void)menuNeedsUpdate:(NSMenu *)menu {
    if (menu.numberOfItems || self.stopped) return;
    NSString *name = self.app.metadata[@"name"];
    [menu addItemWithTitle:[@"Show " stringByAppendingString:name] action:@selector(showApp:) keyEquivalent:@""].target = self;
    for (NSString *identifier in self.options[@"tray"][@"items"]) {
        NSMenuItem *item = [self command:identifier target:self action:@selector(runCommand:)];
        if (item) [menu addItem:item];
    }
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:[@"Quit " stringByAppendingString:name] action:@selector(terminate:) keyEquivalent:@""];
}

- (void)prepareNotifications {
#if !CAP_TEST
    // The center needs its delegate before didFinishLaunching for cold opens.
    if ([self.options[@"notifications"] boolValue]) UNUserNotificationCenter.currentNotificationCenter.delegate = self;
#endif
}

- (void)notificationClicked {
    if (![self.options[@"notifications"] boolValue] || ![self.options[@"notificationClicks"] boolValue]) return;
    if (!self.pending) [self showApp:nil];
    [self activate:@"notification" data:nil from:nil];
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completion {
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([response.actionIdentifier isEqual:UNNotificationDefaultActionIdentifier]) [self notificationClicked];
        completion();
    });
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center willPresentNotification:(UNNotification *)note
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
}

- (void)runShortcut:(NSDictionary *)spec {
    NSMenuItem *item = [self command:spec[@"menu"] target:self action:@selector(runCommand:)];
    if (!item || self.stopped) return;
    if ([spec[@"background"] boolValue]) [self activate:@"shortcut" data:item.representedObject from:nil];
    else [self runCommand:item];
}

static OSStatus pressed(EventHandlerCallRef next, EventRef event, void *context) {
    CapDesktop *desktop = (__bridge CapDesktop *)context;
    EventHotKeyID key;
    NSArray *shortcuts = desktop.options[@"shortcuts"];
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof key, NULL, &key) ||
        key.signature != 'Capl' || key.id >= shortcuts.count) return eventNotHandledErr;
    [desktop runShortcut:shortcuts[key.id]];
    return noErr;
}

- (void)registerShortcuts:(NSArray *)shortcuts {
    EventTypeSpec type = { kEventClassKeyboard, kEventHotKeyPressed };
    if (InstallApplicationEventHandler(pressed, 1, &type, (__bridge void *)self, &_handler)) {
        fprintf(stderr, "Capillary: global keyboard handler unavailable.\n");
        return;
    }
    self.hotKeys = [NSMutableArray array];
    static const UInt32 codes[] = {
        kVK_ANSI_A, kVK_ANSI_B, kVK_ANSI_C, kVK_ANSI_D, kVK_ANSI_E, kVK_ANSI_F, kVK_ANSI_G,
        kVK_ANSI_H, kVK_ANSI_I, kVK_ANSI_J, kVK_ANSI_K, kVK_ANSI_L, kVK_ANSI_M, kVK_ANSI_N,
        kVK_ANSI_O, kVK_ANSI_P, kVK_ANSI_Q, kVK_ANSI_R, kVK_ANSI_S, kVK_ANSI_T, kVK_ANSI_U,
        kVK_ANSI_V, kVK_ANSI_W, kVK_ANSI_X, kVK_ANSI_Y, kVK_ANSI_Z
    };
    for (NSUInteger index = 0; index < shortcuts.count; index++) {
        NSDictionary *spec = shortcuts[index];
        NSString *key = spec[@"key"];
        if (key.length != 1) continue;
        unichar c = [key characterAtIndex:0];
        if (c < 'a' || c > 'z') continue;
        UInt32 flags = cmdKey | optionKey | ([spec[@"shift"] boolValue] ? shiftKey : 0);
        EventHotKeyRef ref;
        EventHotKeyID identifier = {'Capl', (UInt32)index};
        if (RegisterEventHotKey(codes[c - 'a'], flags, identifier, GetApplicationEventTarget(), 0, &ref))
            fprintf(stderr, "Capillary: global shortcut unavailable for %s.\n", [spec[@"menu"] UTF8String]);
        else [self.hotKeys addObject:[NSValue valueWithPointer:ref]];
    }
}

- (void)backgroundTick {
    if (self.tickPending || !self.timer.valid) return;
    [self activate:@"background" data:@{@"intervalSeconds": self.options[@"background"][@"intervalSeconds"],
                                        @"windowsOpen": @(self.app.windows.count > 0)} from:nil];
}

- (void)powerChanged:(NSNotification *)note {
    if (!NSThread.isMainThread) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self powerChanged:note]; });
        return;
    }
    NSString *name = [note.name isEqual:NSWorkspaceWillSleepNotification] ? @"suspend" : @"resume";
#if CAP_PRESENCE
    for (CapWindow *window in self.app.windows.allValues) {
        if (!window.presenceGranted) continue;
        [window cancelVerification];
        [window receive:@"cap.presence.power" json:CapJSON(name)];
    }
#endif
    [self activate:name data:nil from:nil];
}

- (void)start {
    if (!self.pending || self.stopped) return;
#if !CAP_TEST
    if (self.options[@"tray"]) {
        self.tray = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
        self.tray.button.title = self.options[@"tray"][@"title"];
        self.tray.button.toolTip = self.app.metadata[@"name"];
        self.tray.menu = [self trayMenu];
    }
    if ([self.options[@"shortcuts"] count]) [self registerShortcuts:self.options[@"shortcuts"]];
#endif
    if ([self.options[@"powerEvents"] boolValue]) {
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        [center addObserver:self selector:@selector(powerChanged:) name:NSWorkspaceWillSleepNotification object:nil];
        [center addObserver:self selector:@selector(powerChanged:) name:NSWorkspaceDidWakeNotification object:nil];
    }
    NSInteger seconds = [self.options[@"background"][@"intervalSeconds"] integerValue];
    if (seconds >= 1 && seconds <= 86400) {
        __weak CapDesktop *desktop = self;
        self.timer = [NSTimer scheduledTimerWithTimeInterval:seconds repeats:YES block:^(NSTimer *timer) {
            [desktop backgroundTick];
        }];
        self.timer.tolerance = seconds * 0.1;
    }
    NSArray *pending = self.pending;
    self.pending = nil;
    for (dispatch_block_t submit in pending) submit();
}

- (void)stop {
    if (self.stopped) return;
    self.stopped = YES;
    // Release reservations if launch was cancelled before the worker started.
    for (dispatch_block_t submit in self.pending) submit();
    self.pending = nil;
    [self.timer invalidate];
    self.timer = nil;
    if ([self.options[@"powerEvents"] boolValue]) [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
#if !CAP_TEST
    if ([self.options[@"notifications"] boolValue]) UNUserNotificationCenter.currentNotificationCenter.delegate = nil;
#endif
    for (NSValue *key in self.hotKeys) UnregisterEventHotKey(key.pointerValue);
    if (self.handler) RemoveEventHandler(self.handler);
    if (self.tray) [NSStatusBar.systemStatusBar removeStatusItem:self.tray];
}
@end

@interface CapDesktopWindow () <QLPreviewPanelDataSource>
@end

@implementation CapDesktopWindow
- (CapDesktop *)desktop {
    return [(CapWindow *)self.delegate app].desktop;
}
- (BOOL)acceptsPreviewPanelControl:(QLPreviewPanel *)panel {
    return self.desktop.preview.count > 0;
}
- (void)beginPreviewPanelControl:(QLPreviewPanel *)panel { panel.dataSource = self; }
- (void)endPreviewPanelControl:(QLPreviewPanel *)panel { panel.dataSource = nil; }
- (NSInteger)numberOfPreviewItemsInPreviewPanel:(QLPreviewPanel *)panel {
    return self.desktop.preview.count;
}
- (id<QLPreviewItem>)previewPanel:(QLPreviewPanel *)panel previewItemAtIndex:(NSInteger)index {
    return self.desktop.preview[index];
}
@end

@implementation CapDesktopView

- (void)contextAction:(NSMenuItem *)item {
    CapWindow *window = self.owner;
    if (window && window.app.windows[window.identifier] == window)
        [window.app send:CAP_MENU from:window name:item.representedObject json:@"null" reply:nil];
}

- (void)willOpenMenu:(NSMenu *)menu withEvent:(NSEvent *)event {
    [super willOpenMenu:menu withEvent:event];
    CapDesktop *desktop = self.owner.app.desktop;
    BOOL separate = menu.numberOfItems > 0;
    for (NSString *identifier in desktop.options[@"contextMenu"]) {
        NSMenuItem *item = [desktop command:identifier target:self action:@selector(contextAction:)];
        if (!item) continue;
        if (separate) [menu addItem:NSMenuItem.separatorItem];
        separate = NO;
        [menu addItem:item];
    }
}

static BOOL fileDrag(id<NSDraggingInfo> info) {
    return [info.draggingPasteboard.types containsObject:NSPasteboardTypeFileURL];
}

// Consume file drags in the host. Never hand them to WebKit as File objects.
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)info {
    if (!fileDrag(info)) return [super draggingEntered:info];
    if (![self.owner.app.desktop.options[@"drop"] boolValue]) return NSDragOperationNone;
    return (info.draggingSourceOperationMask & NSDragOperationCopy);
}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)info {
    return fileDrag(info) ? [self draggingEntered:info] : [super draggingUpdated:info];
}
- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)info {
    return fileDrag(info) ? [self draggingEntered:info] != NSDragOperationNone : [super prepareForDragOperation:info];
}
- (BOOL)performDragOperation:(id<NSDraggingInfo>)info {
    if (!fileDrag(info)) return [super performDragOperation:info];
    if (![self prepareForDragOperation:info]) return NO;
    NSArray *urls = [info.draggingPasteboard readObjectsForClasses:@[NSURL.class]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey: @YES}];
    return [self.owner.app.desktop openURLs:urls fromDrop:self.owner];
}
- (void)draggingExited:(id<NSDraggingInfo>)info {
    if (!fileDrag(info)) [super draggingExited:info];
}
- (void)concludeDragOperation:(id<NSDraggingInfo>)info {
    if (!fileDrag(info)) [super concludeDragOperation:info];
}
@end
#endif
