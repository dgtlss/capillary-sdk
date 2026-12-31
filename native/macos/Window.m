#import "Desktop.h"
#if CAP_COMPUTE
#include "compute.h"
#endif

@interface CapWindow ()
@property (copy) NSString *validatedURL;
#if CAP_SCALARS
@property (copy) NSArray<NSString *> *scalarNames;
#endif
#if CAP_COMPUTE
@property (copy) NSArray<NSString *> *computeNames;
#endif
@end

@implementation CapWindow
- (instancetype)initWithApp:(CapApp *)app definition:(NSDictionary *)definition {
    if (!(self = [super init])) return nil;
#if CAP_TEST
    _webviewStart = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
#endif
    _app = app;
    _identifier = definition[@"id"];
#if CAP_PRESENCE
    _presenceGranted = [definition[@"permissions"] containsObject:@"UserPresence"];
#endif
    _page = definition[@"page"];
#if CAP_COMPUTE
    _computeNames = [definition[@"compute"] copy];
#endif
    NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable;
    if ([definition[@"resizable"] boolValue]) style |= NSWindowStyleMaskResizable;
    NSRect rect = NSMakeRect(0, 0, [definition[@"width"] doubleValue], [definition[@"height"] doubleValue]);
    // Start WebKit navigation while AppKit prepares the window on the main thread.
#if CAP_TEST
    if (NSProcessInfo.processInfo.environment[@"CAP_TEST_MINIMUM"])
        rect.size = NSMakeSize([definition[@"min_width"] doubleValue], [definition[@"min_height"] doubleValue]);
#endif
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    config.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    [config setURLSchemeHandler:app.assets forURLScheme:@"capillary"];
    WKUserContentController *controller = config.userContentController;
#if CAP_TEST
    CapTestInstall(controller, self);
#endif
    [controller addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"capillary"];
    NSMutableDictionary *metadata = [@{@"window": _identifier, @"app": app.metadata} mutableCopy];
#if CAP_SCALARS
    NSMutableArray *reads = [NSMutableArray array];
    for (NSString *name in app.metadata[@"scalarReads"]) {
        if ([definition[@"commands"] containsObject:name]) [reads addObject:name];
    }
    NSMutableDictionary *publicInfo = [app.metadata mutableCopy];
    [publicInfo removeObjectForKey:@"scalarReads"];
    metadata[@"app"] = publicInfo;
    self.scalarNames = reads;
    metadata[@"scalarReads"] = reads;
#endif
    NSString *meta = CapJSON(metadata);
    NSString *source = [NSString stringWithFormat:@"%@\n(%@);", app.bridge, meta];
    [controller addUserScript:[[WKUserScript alloc] initWithSource:source
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
#if CAP_DESKTOP
    CapDesktopView *desktopView = [[CapDesktopView alloc] initWithFrame:rect configuration:config];
    desktopView.owner = self;
    if ([app.metadata[@"desktop"][@"drop"] boolValue]) [desktopView registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    _view = desktopView;
#else
    _view = [[WKWebView alloc] initWithFrame:rect configuration:config];
#endif
    _view.navigationDelegate = self;
    _view.UIDelegate = self;
    _view.allowsLinkPreview = NO;
#if CAP_DEV
    _view.inspectable = YES;
#endif
    NSURL *url = [[NSURL URLWithString:@CAP_ORIGIN] URLByAppendingPathComponent:_page];
    [_view loadRequest:[NSURLRequest requestWithURL:url]];
#if CAP_TEST
    _loadRequested = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
#endif
#if CAP_DESKTOP
    _window = [[CapDesktopWindow alloc] initWithContentRect:rect styleMask:style backing:NSBackingStoreBuffered defer:NO];
#else
    _window = [[NSWindow alloc] initWithContentRect:rect styleMask:style backing:NSBackingStoreBuffered defer:NO];
#endif
    _window.releasedWhenClosed = NO;
    _window.title = definition[@"title"];
    _window.contentMinSize = NSMakeSize([definition[@"min_width"] doubleValue], [definition[@"min_height"] doubleValue]);
#if CAP_TEST
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    if (env[@"CAP_TEST_APPEARANCE"]) {
        BOOL dark = [env[@"CAP_TEST_APPEARANCE"] isEqual:@"dark"];
        _window.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
    }
#endif
    _window.delegate = self;
    _window.tabbingMode = NSWindowTabbingModeDisallowed;
    [_window center];

#if CAP_HYBRID
    _hybrid = [[CapHybrid alloc] initWithWindow:self definition:definition];
#else
    _window.contentView = _view;
#endif
#if CAP_TEST
    _windowBuilt = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
#endif
    return self;
}

- (BOOL)allows:(NSURL *)url {
    // Reuse only the exact absolute URL already checked for this window.
    if (url && [_validatedURL isEqualToString:url.absoluteString]) return YES;
    if (!url || ![CapAssetPath(url) isEqual:_page] || url.query) return NO;
    self.validatedURL = url.absoluteString;
    return YES;
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    BOOL allow = action.targetFrame.isMainFrame && [action.request.HTTPMethod isEqual:@"GET"] &&
                 [self allows:action.request.URL] && !action.shouldPerformDownload;
    decision(allow ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)params
        initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completion {
    completion(nil);
}

- (void)webView:(WKWebView *)view requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
        initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
        decisionHandler:(void (^)(WKPermissionDecision))decision {
    decision(WKPermissionDecisionDeny);
}

#if CAP_PRESENCE
- (void)cancelVerification {
    [self.verification invalidate];
    self.verification = nil;
}
#endif

- (void)webView:(WKWebView *)view didStartProvisionalNavigation:(WKNavigation *)navigation {
#if CAP_PRESENCE
    [self cancelVerification];
#endif
#if CAP_COMPUTE
    cap_compute_forget((__bridge void *)self);
#endif
    self.ready = NO;
    self.generation++;
}

- (void)webView:(WKWebView *)view didFinishNavigation:(WKNavigation *)navigation {
    if (![self allows:view.URL]) return;
    self.ready = YES;
#if CAP_DEV
    fprintf(stderr, "Capillary ready: %s\n", self.identifier.UTF8String);
#endif
    [self.app send:CAP_READY from:self name:@"" json:@"null" reply:nil];
#if CAP_TEST
    CapTestReady(self);
#endif
}

- (void)showLoadError:(NSString *)reason {
#if CAP_TEST
    CapTestFailure(reason);
#else
    if (self.window.attachedSheet) return;
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"Couldn’t load this window";
    alert.informativeText = reason;
    [alert addButtonWithTitle:@"Reload"];
    [alert addButtonWithTitle:@"Close"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result == NSAlertFirstButtonReturn) [self.view reload];
        else [self.window close];
    }];
#endif
}

- (void)webView:(WKWebView *)view didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (error.code != NSURLErrorCancelled) [self showLoadError:error.localizedDescription];
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (error.code != NSURLErrorCancelled) [self showLoadError:error.localizedDescription];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    self.ready = NO;
    if (self.retried) [self showLoadError:@"The web content process stopped."];
    else { self.retried = YES; [view reload]; }
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
    WKFrameInfo *frame = message.frameInfo;
    if (message.webView != self.view || !frame.isMainFrame ||
        ![self allows:frame.request.URL] || ![self allows:self.view.URL] ||
        self.app.windows[self.identifier] != self) {
        reply(CapError(@"forbidden", @"Untrusted document."), nil);
        return;
    }
    id payload = message.body;
#if CAP_SCALARS
    // Only generated constant-time field projections may run on this thread.
    // Never wait for the worker or let a read pass earlier state mutations.
    if ([payload isKindOfClass:NSNumber.class]) {
        NSUInteger index = [payload unsignedIntegerValue];
        if (index >= _scalarNames.count || [payload doubleValue] != (double)index ||
            CFGetTypeID((__bridge CFTypeRef)payload) == CFBooleanGetTypeID()) {
            reply(CapError(@"invalid_argument", @"Unknown scalar read."), nil);
            return;
        }
        NSString *command = _scalarNames[index];
        CapApp *owner = self.app;
        if (!owner || owner.terminating) {
            reply(CapError(@"closed", @"Application is closing."), nil);
            return;
        }
        if (!owner.statePending) {
            if (self.pending >= CAP_MAX_PENDING || !cap_reserve(&owner->budget, 4)) {
                reply(CapError(@"busy", @"Too many pending commands."), nil);
                return;
            }
            // Window and command identifiers are validated ASCII.
            int64_t value = cap_scalar(owner.session, (const uint8_t *)_identifier.UTF8String, _identifier.length,
                                      (const uint8_t *)command.UTF8String, command.length);
            cap_complete(&owner->budget, 4);
            if (blood_last_trap_code()) reply(CapError(@"runtime", @"Scalar read failed."), nil);
            else if (value == 9007199254740992LL) reply(@NO, nil);
            else if (value == 9007199254740993LL) reply(@YES, nil);
            else if (value == 9007199254740994LL) reply(CapError(@"range", @"Unsafe integer."), nil);
            else if (value > 9007199254740991LL || value < -9007199254740991LL)
                reply(CapError(@"forbidden", @"Invalid scalar grant."), nil);
            else reply(@(value), nil);
            return;
        }
        payload = [command stringByAppendingString:@"\nnull"];
    }
#endif
    NSString *body = [payload isKindOfClass:NSString.class] ? payload : nil;
    if (!body || body.length > CAP_MAX_REQUEST + 65 || [body containsString:@"\0"]) {
        reply(CapError(@"invalid_argument", @"Invalid request envelope."), nil);
        return;
    }
    NSRange divider = [body rangeOfString:@"\n"];
    if (divider.location == NSNotFound || divider.location > 64 || !divider.location) {
        reply(CapError(@"invalid_argument", @"Invalid command."), nil);
        return;
    }
    NSString *name = [body substringToIndex:divider.location];
    NSString *json = [body substringFromIndex:NSMaxRange(divider)];
    if (!name.UTF8String || !json.UTF8String || [json lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > CAP_MAX_REQUEST) {
        reply(CapError(@"invalid_argument", @"Invalid command arguments."), nil);
        return;
    }
#if CAP_DEV || CAP_TEST
    if (cap_diagnostic(self.identifier.UTF8String, name.UTF8String, json.UTF8String)) {
        reply(CapOK(nil), nil);
        return;
    }
#endif
#if CAP_COMPUTE
    if ([name hasPrefix:@"cap.compute."]) {
        const char *key = cap_compute_name(name.UTF8String);
        BOOL allowed = key && [self.computeNames containsObject:@(key)];
        const char *resources = NULL;
#if CAP_TASKS && CAP_BUFFERS
        if (allowed && !strcmp(key, "sumBytes")) resources = NSBundle.mainBundle.resourcePath.fileSystemRepresentation;
#endif
        char *result = cap_compute_request_from((__bridge void *)self, name.UTF8String, json.UTF8String,
                                                allowed, self.identifier.UTF8String, resources);
        reply(result ? @(result) : CapError(@"runtime", @"Compute unavailable."), nil);
        free(result);
        return;
    }
#endif
    size_t bytes = [json lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    CapApp *app = self.app;
    if (!app || self.pending >= CAP_MAX_PENDING || !cap_reserve(&app->budget, bytes)) {
        reply(CapError(@"busy", @"Too many pending commands."), nil);
        return;
    }
    self.pending++;
    [self.app send:CAP_INVOKE from:self name:name json:json reply:^(NSString *result) {
        self.pending--;
        cap_complete(&app->budget, bytes);
        reply(result, nil);
    }];
}

- (void)receive:(NSString *)event json:(NSString *)json {
    if (!self.ready || ![self allows:self.view.URL]) return;
    [self.view callAsyncJavaScript:@"globalThis.__capillaryDeliver(eventName, eventJSON)"
        arguments:@{@"eventName": event, @"eventJSON": json} inFrame:nil
        inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)windowDidBecomeKey:(NSNotification *)note {
    [self.app send:CAP_FOCUSED from:self name:@"" json:@"null" reply:nil];
}
- (void)windowDidResignKey:(NSNotification *)note {
    [self.app send:CAP_BLURRED from:self name:@"" json:@"null" reply:nil];
}
- (void)windowWillClose:(NSNotification *)note {
#if CAP_PRESENCE
    [self cancelVerification];
#endif
#if CAP_COMPUTE
    cap_compute_forget((__bridge void *)self);
#endif
    self.generation++;
    self.ready = NO;
#if CAP_HYBRID
    [self.hybrid.settings close];
#endif
    [self.filePanel cancel:nil];
    if (self.messagePanel) [self.window endSheet:self.messagePanel.window returnCode:NSModalResponseCancel];
    [self.view.configuration.userContentController removeScriptMessageHandlerForName:@"capillary" contentWorld:WKContentWorld.pageWorld];
    self.view.navigationDelegate = nil;
    self.view.UIDelegate = nil;
    [self.view stopLoading];
    self.window.delegate = nil;
    [self.app send:CAP_CLOSED from:self name:@"" json:@"null" reply:nil];
    [self.app.windows removeObjectForKey:self.identifier];
}
@end
