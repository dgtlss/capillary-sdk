#import "Desktop.h"

NSString *CapJSON(id object) {
    if (!object) object = NSNull.null;
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:object options:NSJSONWritingFragmentsAllowed error:nil];
    return [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
}
NSString *CapOK(id value) { return CapJSON(@{@"ok": @YES, @"value": value ?: NSNull.null}); }
NSString *CapError(NSString *code, NSString *message) {
    return CapJSON(@{@"ok": @NO, @"error": @{@"code": code, @"message": message}});
}

NSString *CapStore(NSDictionary *op, NSString *appID) {
    NSString *failure = CapError(@"storage", @"Could not access the app's data.");
    NSFileManager *fm = NSFileManager.defaultManager;
    NSURL *base = [fm URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    NSURL *root = [[base URLByAppendingPathComponent:appID] URLByAppendingPathComponent:@"Store"];
#if CAP_TEST
    NSString *tmp = NSProcessInfo.processInfo.environment[@"CAP_TEST_DIR"];
    if (tmp) root = [NSURL fileURLWithPath:[tmp stringByAppendingPathComponent:@"Store"]];
#endif
    if (!root || ![fm createDirectoryAtURL:root withIntermediateDirectories:YES
                                attributes:@{NSFilePosixPermissions: @0700} error:nil]) return failure;
    char *bytes = NULL;
    int status = cap_store(root.fileSystemRepresentation, [op[@"method"] UTF8String],
                           [op[@"key"] UTF8String], [op[@"text"] UTF8String], &bytes);
    if (status) return failure;
    if (!bytes) return CapOK(nil);
    NSString *text = [NSString stringWithUTF8String:bytes];
    free(bytes);
    return text ? CapOK(text) : failure;
}

static NSPasteboard *CapClipboard(void) {
#if CAP_TEST
    static NSPasteboard *isolated;
    if (!isolated) isolated = [NSPasteboard pasteboardWithUniqueName];
    return isolated;
#else
    return NSPasteboard.generalPasteboard;
#endif
}

@implementation CapWindow (Operations)

- (void)showMessage:(NSDictionary *)op reply:(CapReply)reply {
    BOOL confirm = [op[@"method"] isEqual:@"cap.dialog.confirm"];
    NSAlert *alert = [NSAlert new];
    alert.alertStyle = NSAlertStyleInformational;
    alert.messageText = op[@"key"];
    alert.informativeText = op[@"text"];
    [alert addButtonWithTitle:op[@"accept"]];
    if (confirm) [alert addButtonWithTitle:@"Cancel"].keyEquivalent = @"\e";
    self.messagePanel = alert;
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        self.messagePanel = nil;
        reply(CapOK(confirm ? @(response == NSAlertFirstButtonReturn) : nil));
    }];
}

- (void)textFile:(NSURL *)url operation:(NSDictionary *)op reply:(CapReply)reply {
    if ([op[@"method"] isEqual:@"cap.dialog.importFile"]) {
        if (!url.isFileURL || !url.path || self.app.windows[self.identifier] != self) {
            reply(CapError(@"closed", @"Import cancelled."));
            return;
        }
        // Deliver the picker result directly to Blood. The page never receives the path.
        [self.app send:CAP_ACTIVATED from:self name:@"import" json:CapJSON(@[url.path]) reply:nil];
        reply(CapOK(@YES));
        return;
    }
    dispatch_async(self.app.worker, ^{
        NSString *result;
        if ([op[@"method"] isEqual:@"cap.dialog.saveText"]) {
            BOOL saved = [op[@"text"] writeToURL:url atomically:YES encoding:NSUTF8StringEncoding error:nil];
            result = saved ? CapOK(@YES) : CapError(@"write", @"Could not save this file.");
        } else {
            size_t size = 0;
            char *bytes = cap_read_text(url.fileSystemRepresentation, &size);
            NSString *text = bytes ? [[NSString alloc] initWithBytesNoCopy:bytes length:size
                                                                  encoding:NSUTF8StringEncoding freeWhenDone:YES] : nil;
            result = text ? CapOK(@{@"name": url.lastPathComponent, @"text": text})
                          : CapError(@"read", @"Choose a UTF-8 text file up to 1 MiB.");
        }
        dispatch_async(dispatch_get_main_queue(), ^{ reply(result); });
    });
}

- (void)chooseFile:(NSDictionary *)op reply:(CapReply)reply {
    BOOL save = [op[@"method"] isEqual:@"cap.dialog.saveText"];
#if CAP_TEST
    NSURL *folder = [NSURL fileURLWithPath:NSProcessInfo.processInfo.environment[@"CAP_TEST_DIR"] isDirectory:YES];
    if (self.useTestFile) {
        self.useTestFile = NO;
        [self textFile:[folder URLByAppendingPathComponent:@"document.txt"] operation:op reply:reply];
        return;
    }
#endif
    NSSavePanel *panel = save ? NSSavePanel.savePanel : NSOpenPanel.openPanel;
    if (save) panel.nameFieldStringValue = op[@"key"];
#if CAP_TEST
    panel.directoryURL = folder;
#endif
    self.filePanel = panel;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse response) {
        self.filePanel = nil;
        if (response != NSModalResponseOK || !panel.URL) { reply(CapOK(save ? @NO : nil)); return; }
        [self textFile:panel.URL operation:op reply:reply];
    }];
}

#if CAP_PRESENCE
- (void)checkPresence:(NSDictionary *)op reply:(CapReply)reply {
#if CAP_TEST
    reply(CapOK(@NO));
#else
    // A new biometric-only context for each request. Never reuse device unlock.
    LAContext *context = [LAContext new];
    context.localizedFallbackTitle = @"";
    context.touchIDAuthenticationAllowableReuseDuration = 0;
    LAPolicy policy = LAPolicyDeviceOwnerAuthenticationWithBiometrics;
    BOOL available = [context canEvaluatePolicy:policy error:nil] && context.biometryType == LABiometryTypeTouchID;
    if (!available || [op[@"method"] isEqual:@"cap.presence.available"]) {
        reply(CapOK(@(available)));
        return;
    }
    if (!self.window.isKeyWindow || self.verification) {
        reply(CapOK(@NO));
        return;
    }
    self.verification = context;
    NSUInteger generation = self.generation;
    [context evaluatePolicy:policy localizedReason:op[@"text"] reply:^(BOOL success, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            BOOL current = self.verification == context && generation == self.generation &&
                !self.app.terminating && self.app.windows[self.identifier] == self;
            if (self.verification == context) self.verification = nil;
            reply(CapOK(@(current && success && !error)));
        });
    }];
#endif
}
#endif

- (void)performNative:(NSDictionary *)op reply:(CapReply)reply {
    NSString *method = op[@"method"];
    if ([method isEqual:@"cap.window.title"]) self.window.title = op[@"text"];
#if CAP_PRESENCE
    else if ([method isEqual:@"cap.presence.available"] || [method isEqual:@"cap.presence.verify"]) {
        [self checkPresence:op reply:reply];
        return;
    }
#endif
#if CAP_SPARKLE
    else if ([method isEqual:@"cap.updates.check"]) { [self.app checkForAppUpdate:reply]; return; }
#endif
    else if ([method isEqual:@"cap.window.minimize"]) [self.window miniaturize:nil];
    else if ([method isEqual:@"cap.window.zoom"]) [self.window zoom:nil];
#if CAP_DESKTOP
    else if ([method isEqual:@"cap.notifications.show"] && [self.app.metadata[@"desktop"][@"notifications"] boolValue]) {
        CapNotify(op[@"key"], op[@"text"]);
    }
#endif
    else if ([method isEqual:@"cap.window.close"]) {
        reply(CapOK(nil));
        dispatch_async(dispatch_get_main_queue(), ^{ [self.window close]; });
        return;
    } else if ([method isEqual:@"cap.clipboard.read"]) {
        NSString *value = [CapClipboard() stringForType:NSPasteboardTypeString];
        if ([value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > CAP_TEXT_LIMIT)
            reply(CapError(@"too_large", @"Clipboard text exceeds 1 MiB."));
        else reply(CapOK(value));
        return;
    } else if ([method isEqual:@"cap.clipboard.write"]) {
        NSPasteboard *pb = CapClipboard();
        [pb clearContents];
        if (![pb setString:op[@"text"] forType:NSPasteboardTypeString]) {
            reply(CapError(@"clipboard", @"Could not copy text."));
            return;
        }
    } else if ([method hasPrefix:@"cap.dialog."]) {
        if (self.filePanel || self.messagePanel || self.window.attachedSheet)
            reply(CapError(@"busy", @"Finish the current dialog first."));
        else if ([method isEqual:@"cap.dialog.importFile"] || [method isEqual:@"cap.dialog.openText"] || [method isEqual:@"cap.dialog.saveText"])
            [self chooseFile:op reply:reply];
        else if ([method isEqual:@"cap.dialog.message"] || [method isEqual:@"cap.dialog.confirm"])
            [self showMessage:op reply:reply];
        else reply(CapError(@"forbidden", @"Unsupported dialog."));
        return;
    } else {
        reply(CapError(@"forbidden", @"Unsupported native operation."));
        return;
    }
    reply(CapOK(nil));
}
@end
