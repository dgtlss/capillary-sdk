#import "Desktop.h"
#if CAP_COMPUTE
#include "compute.h"
#endif

#if CAP_SERVICES
NSString *CapService(NSDictionary *op, NSDictionary *metadata);
#endif

#if CAP_SPARKLE
#import <Sparkle/Sparkle.h>

@interface CapApp ()
@property (strong) SPUStandardUpdaterController *updates;
@end
#endif

static NSMenu *addMenu(NSMenu *bar, NSString *title) {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
    NSMenuItem *item = [bar addItemWithTitle:title action:nil keyEquivalent:@""];
    item.submenu = menu;
    return menu;
}

static NSMenuItem *addItem(NSMenu *menu, NSString *title, SEL action, NSString *key) {
    return [menu addItemWithTitle:title action:action keyEquivalent:key];
}

@implementation CapApp

- (void)installMenus {
    NSMenu *bar = [NSMenu new];
    NSString *name = self.metadata[@"name"];
    NSMenu *app = addMenu(bar, name);
    addItem(app, [@"About " stringByAppendingString:name], @selector(orderFrontStandardAboutPanel:), @"");
#if CAP_HYBRID
    for (NSDictionary *spec in self.config[@"windows"]) {
        if (![spec[@"settings"] count]) continue;
        [app addItem:NSMenuItem.separatorItem];
        addItem(app, @"Settings…", @selector(showSettings:), @",").target = self;
        break;
    }
#endif
#if CAP_SPARKLE
    self.updates = [[SPUStandardUpdaterController alloc] initWithStartingUpdater:NO updaterDelegate:nil userDriverDelegate:nil];
    if ([[NSBundle.mainBundle objectForInfoDictionaryKey:@"CapillaryCohorts"] boolValue]) {
        NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
        NSNumber *cohort = [defaults objectForKey:@"CapillaryUpdateCohort"];
        if (![cohort isKindOfClass:NSNumber.class] || cohort.integerValue < 0 || cohort.integerValue >= 100) {
            cohort = @(arc4random_uniform(100));
            [defaults setObject:cohort forKey:@"CapillaryUpdateCohort"];
        }
        self.updates.updater.httpHeaders = @{@"X-Capillary-Cohort": @(cohort.integerValue).stringValue};
    }
    [self.updates startUpdater];
    addItem(app, @"Check for Updates…", @selector(checkForUpdates:), @"").target = self.updates;
    NSMenuItem *automatic = addItem(app, @"Automatically Update", @selector(toggleUpdates:), @"");
    automatic.target = self;
    automatic.state = self.updates.updater.automaticallyChecksForUpdates ? NSControlStateValueOn : NSControlStateValueOff;
#endif
    [app addItem:NSMenuItem.separatorItem];
    addItem(app, [@"Hide " stringByAppendingString:name], @selector(hide:), @"h");
    addItem(app, @"Hide Others", @selector(hideOtherApplications:), @"h").keyEquivalentModifierMask =
        NSEventModifierFlagCommand | NSEventModifierFlagOption;
    addItem(app, @"Show All", @selector(unhideAllApplications:), @"");
    [app addItem:NSMenuItem.separatorItem];
    addItem(app, [@"Quit " stringByAppendingString:name], @selector(terminate:), @"q");

    NSMutableDictionary *menus = [NSMutableDictionary dictionary];
    menus[@"File"] = addMenu(bar, @"File");
    for (NSDictionary *spec in self.config[@"menu"]) {
        NSString *title = spec[@"menu"];
        if (!menus[title]) menus[title] = addMenu(bar, title);
        // AppKit encodes shifted letters in the key equivalent itself.
        NSString *key = spec[@"key"];
        if ([spec[@"shift"] boolValue]) key = key.uppercaseString;
        NSMenuItem *item = addItem(menus[title], spec[@"label"], @selector(menuAction:), key);
        item.target = self;
        item.representedObject = spec[@"id"];
    }
    NSMenu *file = menus[@"File"];
#if CAP_DESKTOP
    [self.desktop installWithAppMenu:app fileMenu:file];
#endif
    if (file.numberOfItems) [file addItem:NSMenuItem.separatorItem];
    addItem(file, @"Close Window", @selector(performClose:), @"w");
    NSMenu *edit = menus[@"Edit"] ?: addMenu(bar, @"Edit");
    addItem(edit, @"Undo", @selector(undo:), @"z");
    addItem(edit, @"Redo", @selector(redo:), @"Z");
    [edit addItem:NSMenuItem.separatorItem];
    addItem(edit, @"Cut", @selector(cut:), @"x");
    addItem(edit, @"Copy", @selector(copy:), @"c");
    addItem(edit, @"Paste", @selector(paste:), @"v");
    addItem(edit, @"Select All", @selector(selectAll:), @"a");
    NSMenu *window = menus[@"Window"] ?: addMenu(bar, @"Window");
    addItem(window, @"Minimize", @selector(performMiniaturize:), @"m");
    addItem(window, @"Zoom", @selector(performZoom:), @"");
    [window addItem:NSMenuItem.separatorItem];
    addItem(window, @"Bring All to Front", @selector(arrangeInFront:), @"");
    NSApp.windowsMenu = window;
    NSApp.mainMenu = bar;
}

#if CAP_SPARKLE
- (void)checkForAppUpdate:(CapReply)reply {
    if (!self.updates.updater.canCheckForUpdates) {
        reply(CapError(@"busy", @"An update check is already in progress."));
        return;
    }
    [self.updates checkForUpdates:nil];
    reply(CapOK(nil));
}

- (void)toggleUpdates:(NSMenuItem *)item {
    BOOL enabled = !self.updates.updater.automaticallyChecksForUpdates;
    self.updates.updater.automaticallyChecksForUpdates = enabled;
    self.updates.updater.automaticallyDownloadsUpdates = enabled;
    item.state = enabled ? NSControlStateValueOn : NSControlStateValueOff;
}
#endif

#if CAP_HYBRID
- (CapHybrid *)settingsOwner {
    CapHybrid *fallback = nil;
    for (NSDictionary *spec in self.config[@"windows"]) {
        if (![spec[@"settings"] count]) continue;
        CapWindow *owner = self.windows[spec[@"id"]];
        if (!owner) continue;
        NSWindow *key = NSApp.keyWindow;
        if (key && (owner.window == key || owner.hybrid.settings == key)) return owner.hybrid;
        if (!fallback || owner.window == NSApp.mainWindow) fallback = owner.hybrid;
    }
    return fallback;
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    return item.action != @selector(showSettings:) || [self settingsOwner] != nil;
}

- (void)showSettings:(id)sender {
    [[self settingsOwner] showSettings];
}
#endif

- (void)menuAction:(NSMenuItem *)sender {
    CapWindow *target = nil;
    for (CapWindow *source in self.windows.allValues) {
        if (source.window == NSApp.keyWindow) { target = source; break; }
        if (source.window == NSApp.mainWindow) target = source;
    }
    if (!target) target = self.windows.allValues.firstObject;
    if (target) [self send:CAP_MENU from:target name:sender.representedObject json:@"null" reply:nil];
}

- (void)open:(NSString *)identifier {
    if (self.terminating) return;
    CapWindow *target = self.windows[identifier];
    if (!target) {
        for (NSDictionary *spec in self.config[@"windows"]) {
            if (![spec[@"id"] isEqual:identifier]) continue;
            target = [[CapWindow alloc] initWithApp:self definition:spec];
            self.windows[identifier] = target;
            break;
        }
    }
    if (target.window.miniaturized) [target.window deminiaturize:nil];
#if CAP_TEST
    if (getenv("CAP_TEST_FOREGROUND")) [target.window orderFrontRegardless];
    else [target.window orderBack:nil];
#else
#if CAP_DEV
    if (getenv("CAP_DEV_BACKGROUND")) { [target.window orderBack:nil]; return; }
#endif
    [target.window makeKeyAndOrderFront:nil];
#endif
}

- (void)apply:(NSArray *)effects {
    for (NSDictionary *effect in effects) {
        NSString *op = effect[@"op"], *identifier = effect[@"window"];
        CapWindow *target = self.windows[identifier];
        if ([op isEqual:@"event"] || [op isEqual:@"broadcast"]) {
            NSArray *recipients = [op isEqual:@"broadcast"] ? self.windows.allValues : (target ? @[target] : @[]);
            for (CapWindow *w in recipients) [w receive:effect[@"name"] json:effect[@"data"]];
        } else if ([op isEqual:@"open"]) [self open:identifier];
#if CAP_HYBRID
        else if ([op isEqual:@"control"]) [target.hybrid update:effect[@"name"] value:effect[@"data"]];
#endif
        else if ([op isEqual:@"title"]) target.window.title = effect[@"data"];
        else if ([op isEqual:@"close"]) [target.window close];
        else if ([op isEqual:@"quit"]) [NSApp terminate:nil];
    }
}

- (void)send:(enum cap_kind)kind from:(CapWindow *)source name:(NSString *)name
        json:(NSString *)json reply:(CapReply)reply {
    if (self.terminating) {
        if (reply) reply(CapError(@"closed", @"Application is closing."));
        return;
    }
    NSString *identifier = source.identifier ?: @"";
    NSUInteger generation = source.generation;
#if CAP_SCALARS
    self.statePending++;
#endif
    dispatch_async(self.worker, ^{
        @autoreleasepool {
            cap_packet result = cap_dispatch(self.session, kind, identifier.UTF8String, name.UTF8String, json.UTF8String);
            NSString *response = nil;
            NSDictionary *op = nil;
            NSArray *actions = nil;
            if (result.data) {
                if (result.tag == CAP_REPLY) {
                    response = [[NSString alloc] initWithBytes:result.data length:result.size encoding:NSUTF8StringEncoding];
                } else {
                    NSData *buffer = [NSData dataWithBytesNoCopy:result.data length:result.size freeWhenDone:NO];
                    NSDictionary *packet = [NSJSONSerialization JSONObjectWithData:buffer options:0 error:nil];
                    if (result.tag == CAP_BATCH) {
                        response = packet[@"reply"];
                        actions = packet[@"effects"];
                    } else if ([packet[@"method"] hasPrefix:@"cap.store."]) {
                        response = CapStore(packet, self.metadata[@"id"]);
#if CAP_SERVICES
                    } else if ([packet[@"service"] boolValue]) {
                        // Keep slow I/O off the state queue. Storage and SQLite remain ordered.
                        if ([packet[@"method"] isEqual:@"cap.http.request"] ||
                            [packet[@"method"] isEqual:@"cap.process.run"]) {
                            cap_release(&result);
                            // Only the serial dispatch queue creates this pool.
                            if (!self.background) {
                                self.background = [NSOperationQueue new];
                                self.background.maxConcurrentOperationCount = 2;
                            }
                            [self.background addOperationWithBlock:^{
                                NSString *value = CapService(packet, self.metadata);
                                dispatch_async(dispatch_get_main_queue(), ^{
#if CAP_SCALARS
                                    self.statePending--;
#endif
                                    BOOL active = !self.terminating && self.windows[identifier] == source &&
                                        cap_accepts_result(kind, generation, source.generation, source != nil);
                                    if (reply) reply(active ? value : CapError(@"closed", @"Window was closed."));
                                });
                            }];
                            return;
                        }
                        response = CapService(packet, self.metadata);
#endif
                    } else op = packet;
                }
            }
            cap_release(&result);
            dispatch_async(dispatch_get_main_queue(), ^{
#if CAP_SCALARS
                self.statePending--;
#endif
                CapWindow *current = self.windows[identifier];
                if (self.terminating || (current && current != source) ||
                    !cap_accepts_result(kind, generation, source.generation, current != nil)) {
                    if (reply) reply(CapError(@"closed", @"Window was closed."));
                    return;
                }
                if (kind == CAP_INVOKE && op && reply) { [source performNative:op reply:reply]; return; }
                if (reply) reply(response ?: CapError(@"runtime", @"Blood handler failed."));
                if (actions.count) [self apply:actions];
            });
        }
    });
}

- (void)applicationWillFinishLaunching:(NSNotification *)note {
#if CAP_DESKTOP
    [self.desktop prepareNotifications];
#endif
    self.windows = [NSMutableDictionary dictionary];
    [self send:CAP_STARTED from:nil name:@"" json:@"null" reply:nil];
    // Start visible WebKit views while AppKit completes launch and menu setup.
    // Hidden windows still allocate nothing until the application opens them.
    for (NSDictionary *spec in self.config[@"windows"]) {
        if ([spec[@"visible"] boolValue])
            self.windows[spec[@"id"]] = [[CapWindow alloc] initWithApp:self definition:spec];
    }
}

#if CAP_DESKTOP
- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {
    [self.desktop openURLs:urls fromDrop:nil];
}
#endif

- (void)applicationDidFinishLaunching:(NSNotification *)note {
#if CAP_DEV
    if (getenv("CAP_DEV_ROOT")) {
        NSString *root = NSProcessInfo.processInfo.environment[@"CAP_DEV_ROOT"];
        NSString *updates = [root.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"hot.json"];
        self.control = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, STDIN_FILENO, 0, dispatch_get_main_queue());
        __weak CapApp *weakApp = self;
        dispatch_source_set_event_handler(self.control, ^{
            char buffer[32];
            ssize_t count = read(STDIN_FILENO, buffer, sizeof buffer);
            if (count < 0 && errno == EINTR) return;
            if (count <= 0) { [NSApp terminate:nil]; return; }
            if (memchr(buffer, 'r', (size_t)count)) {
                NSString *update = [NSString stringWithContentsOfFile:updates encoding:NSUTF8StringEncoding error:nil];
                for (CapWindow *w in weakApp.windows.allValues) {
                    if (count > 1 || !update || !w.ready) { [w.view reloadFromOrigin]; continue; }
                    [w.view callAsyncJavaScript:@"if (globalThis.__capillaryReload) __capillaryReload(update); else location.reload()"
                        arguments:@{@"update": update} inFrame:nil
                        inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
                }
            }
        });
        dispatch_resume(self.control);
    }
#endif
#if CAP_DESKTOP || CAP_HYBRID || CAP_SPARKLE
    [self installMenus];
#endif
    for (NSDictionary *spec in self.config[@"windows"]) if ([spec[@"visible"] boolValue]) [self open:spec[@"id"]];
#if CAP_DESKTOP
    [self.desktop start];
#endif
#if CAP_TEST
    [self open:NSProcessInfo.processInfo.environment[@"CAP_TEST_WINDOW"]];
#else
#if CAP_DEV
    if (!getenv("CAP_DEV_BACKGROUND"))
#endif
    [NSApp activate];
#endif
#if !CAP_DESKTOP && !CAP_HYBRID && !CAP_SPARKLE
    // Let WebKit process pending navigation work before building the menus.
    // Integrations that need menus at launch still install them synchronously.
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!self.terminating) [self installMenus];
    });
#endif
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return [self.config[@"quit_on_last_close"] boolValue];
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
    if (!flag) {
        for (NSDictionary *spec in self.config[@"windows"]) if ([spec[@"visible"] boolValue]) [self open:spec[@"id"]];
    }
    return YES;
}

- (void)applicationWillTerminate:(NSNotification *)note {
    self.terminating = YES;
#if CAP_COMPUTE
    cap_compute_shutdown();
#endif
#if CAP_DESKTOP
    [self.desktop stop];
#endif
#if CAP_DEV
    if (self.control) dispatch_source_cancel(self.control);
#endif
    dispatch_sync(self.worker, ^{
        cap_packet final = cap_dispatch(self.session, CAP_QUITTING, "", "", "null");
        cap_release(&final);
        cap_destroy(self.session);
        self.session = 0;
    });
#if CAP_SERVICES
    [self.background cancelAllOperations];
    [self.background waitUntilAllOperationsAreFinished];
#endif
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        CapApp *delegate = [CapApp new];
        NSString *resources = NSBundle.mainBundle.resourcePath;
        NSData *metadata = [NSData dataWithContentsOfFile:[resources stringByAppendingPathComponent:@"app.json"]];
        if (metadata) delegate.metadata = [NSJSONSerialization JSONObjectWithData:metadata options:0 error:nil];
        BOOL describe = argc == 2 && !strcmp(argv[1], "--capillary-describe");
#if CAP_DESKTOP && !CAP_TEST
        // Hold the lock until process exit, including Blood startup and shutdown.
        if (!describe && [delegate.metadata[@"desktop"][@"singleInstance"] boolValue] &&
            CapClaimInstance(delegate.metadata[@"id"]) < 0) {
            if (errno != EWOULDBLOCK) { perror("Capillary: instance lock"); return 1; }
            for (NSRunningApplication *app in [NSRunningApplication runningApplicationsWithBundleIdentifier:delegate.metadata[@"id"]]) {
                if (app.processIdentifier != getpid()) { [app activateWithOptions:0]; break; }
            }
            return 0;
        }
#endif
        // Run pure configure/start on the state queue while AppKit attaches to the
        // window server. The build-time description must remain headless.
        dispatch_block_t start = ^{
#if CAP_TEST
            delegate.stateStart = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
#endif
            cap_packet config;
            delegate.session = cap_create(&config);
            if (!delegate.session)
                fprintf(stderr, "Capillary: %s\n", config.data ?: "could not start the Blood session");
            else if (describe) puts(config.data);
            else delegate.config = [NSJSONSerialization JSONObjectWithData:
                [NSData dataWithBytes:config.data length:config.size] options:0 error:nil];
            cap_release(&config);
#if CAP_TEST
            delegate.stateEnd = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
#endif
            if (delegate.config)
                delegate.bridge = [NSString stringWithContentsOfFile:[resources stringByAppendingPathComponent:@"bridge.js"]
                                                           encoding:NSUTF8StringEncoding error:nil];
        };
        if (describe) {
            start();
            if (!delegate.session) return 1;
            cap_destroy(delegate.session);
            return 0;
        }
        delegate.worker = dispatch_queue_create("dev.capillary.blood", DISPATCH_QUEUE_SERIAL);
        dispatch_async(delegate.worker, start);
        NSApplication *application = NSApplication.sharedApplication;
        dispatch_sync(delegate.worker, ^{}); // Publish the session before launch callbacks.
        if (!delegate.session) return 1;
        NSString *root = [resources stringByAppendingPathComponent:@"web"];
        if (!delegate.config || !delegate.metadata || !delegate.bridge || !root) {
            fprintf(stderr, "Capillary: incomplete app bundle. Rebuild with capillary build.\n");
            cap_destroy(delegate.session);
            return 1;
        }
#if CAP_DEV
        root = NSProcessInfo.processInfo.environment[@"CAP_DEV_ROOT"] ?: root;
#endif
        delegate.assets = [[CapAssets alloc] initWithRoot:root];
#if CAP_DESKTOP
        delegate.desktop = [[CapDesktop alloc] initWithApp:delegate];
#endif
#if CAP_TEST
        [application setActivationPolicy:NSApplicationActivationPolicyAccessory];
#else
#if CAP_DEV
        [application setActivationPolicy:getenv("CAP_DEV_BACKGROUND") ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular];
#else
        [application setActivationPolicy:NSApplicationActivationPolicyRegular];
#endif
#endif
        application.delegate = delegate;
        [application run];
        if (delegate.session) cap_destroy(delegate.session);
    }
    return 0;
}
