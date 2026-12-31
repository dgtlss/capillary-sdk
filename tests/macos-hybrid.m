// Link the real host with -Dmain=CapHostMain and record the calls to Blood.
#undef main
#import "macos/Desktop.h"
#import <assert.h>

@interface CapApp (HybridTests)
- (void)installMenus;
- (void)apply:(NSArray *)effects;
@end

@interface ControlApp : CapApp
@property (strong) NSMutableArray *events;
@end

@implementation ControlApp
- (void)send:(enum cap_kind)kind from:(CapWindow *)window name:(NSString *)name
        json:(NSString *)json reply:(CapReply)reply {
    if (kind == CAP_CONTROL) [self.events addObject:@[window.identifier, name, json]];
    if (reply) reply(CapOK(nil));
}
@end

static NSDictionary *control(NSString *name, NSString *label, NSString *kind, NSString *value) {
    return @{@"id": name, @"kind": kind, @"label": label, @"value": value,
             @"enabled": @(![name isEqual:@"disabled"]), @"items": [kind isEqual:@"select"] ? @[@"Light", @"Dark"] : @[]};
}

static NSControl *findControl(NSView *view, NSString *name) {
    if ([view.identifier isEqual:name] && [view isKindOfClass:NSControl.class]) return (NSControl *)view;
    for (NSView *child in view.subviews) {
        NSControl *control = findControl(child, name);
        if (control) return control;
    }
    return nil;
}

int main(void) {
    @autoreleasepool {
        [NSApplication.sharedApplication setActivationPolicy:NSApplicationActivationPolicyProhibited];
        ControlApp *app = [ControlApp new];
        app.metadata = @{@"name": @"Test"};
        app.bridge = @"(() => {})";
        app.assets = [[CapAssets alloc] initWithRoot:@"tests/desktop/web"];
        app.events = [NSMutableArray array];
        app.windows = [NSMutableDictionary dictionary];
        NSDictionary *main = @{
            @"id": @"main", @"title": @"Notes", @"page": @"index.html", @"width": @900, @"height": @600,
            @"min_width": @320, @"min_height": @240, @"titlebar": @"unified", @"resizable": @YES, @"vibrancy": @YES,
            @"toolbar": @[control(@"add", @"New Note", @"button", @""), control(@"query", @"Search", @"search", @"")],
            @"sidebar": @[control(@"pinned", @"Pinned only", @"toggle", @"false"),
                          control(@"theme", @"Appearance", @"select", @"Dark")],
            @"settings": @[control(@"alias", @"Author", @"text", @"Anne"), control(@"disabled", @"Read only", @"toggle", @"true")]
        };
        NSDictionary *secondary = @{
            @"id": @"second", @"title": @"Other", @"page": @"index.html", @"width": @420, @"height": @300,
            @"titlebar": @"hidden", @"settings": @[control(@"alias", @"Author", @"text", @"Robin")]
        };
        app.config = @{@"windows": @[main, secondary]};
        [app installMenus];
        [app open:@"main"];
        CapWindow *w = app.windows[@"main"];
        [w.window.contentView layoutSubtreeIfNeeded];
        NSSplitViewController *split = (id)w.window.contentViewController;
        assert(split.splitViewItems.firstObject.behavior == NSSplitViewItemBehaviorSidebar);
        assert([w.view.superview isKindOfClass:NSVisualEffectView.class]);
        assert(w.window.toolbarStyle == NSWindowToolbarStyleUnified);
        NSToolbar *toolbar = w.window.toolbar;
        NSButton *add = (id)toolbar.items[toolbar.items.count - 2].view;
        NSSearchField *search = (id)toolbar.items.lastObject.view;
        assert([add isKindOfClass:NSButton.class] && [search isKindOfClass:NSSearchField.class]);
        NSButton *toggle = (id)findControl(split.view, @"pinned");
        NSPopUpButton *popup = (id)findControl(split.view, @"theme");
        assert(toggle.enabled && [popup.titleOfSelectedItem isEqual:@"Dark"]);
        NSSize expected = getenv("CAP_TEST_MINIMUM") ? NSMakeSize(320, 240) : NSMakeSize(900, 600);
        assert(NSEqualSizes(w.view.bounds.size, expected));
        assert(NSWidth(toggle.frame) > 0 && NSWidth(popup.frame) > 0);
        assert(!app.events.count);
        [add performClick:nil];
        [toggle performClick:nil];
        [popup selectItemWithTitle:@"Light"];
        [popup sendAction:popup.action to:popup.target];
        search.stringValue = @"a \"quote\" 🍎";
        [NSNotificationCenter.defaultCenter postNotificationName:NSControlTextDidChangeNotification object:search];
        assert(([app.events isEqual:@[@[@"main", @"add", @"\"\""], @[@"main", @"pinned", @"\"true\""],
            @[@"main", @"theme", @"\"Light\""], @[@"main", @"query", CapJSON(search.stringValue)]]]));
        assert(!app->budget.count);

        NSMenu *menu = NSApp.mainMenu.itemArray.firstObject.submenu;
        NSInteger index = [menu indexOfItemWithTitle:@"Settings…"];
        assert(index != -1 && [[[menu itemAtIndex:index] keyEquivalent] isEqual:@","]);
        [menu update];
        assert([menu itemAtIndex:index].enabled && !w.hybrid.settings);
        [app apply:@[@{@"op": @"control", @"window": @"main", @"name": @"alias", @"data": @"Alex"}]];
        assert(!w.hybrid.settings && app.events.count == 4);
        NSEvent *shortcut = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
            modifierFlags:NSEventModifierFlagCommand timestamp:NSProcessInfo.processInfo.systemUptime
            windowNumber:w.window.windowNumber context:nil characters:@"," charactersIgnoringModifiers:@","
            isARepeat:NO keyCode:43];
        assert([NSApp.mainMenu performKeyEquivalent:shortcut]);
        NSPanel *panel = w.hybrid.settings;
        NSTextField *author = (id)findControl(panel.contentView, @"alias");
        assert(panel.visible && [author.stringValue isEqual:@"Alex"]);
        assert([panel makeFirstResponder:author]);
        NSTextView *editor = (id)author.currentEditor;
        [editor insertText:@"Lou" replacementRange:NSMakeRange(0, 4)];
        assert(([app.events.lastObject isEqual:@[@"main", @"alias", @"\"Lou\""]]));
        assert(![w.hybrid activateControl:@"query" value:@"one\ntwo"]);
        NSString *longText = [@"" stringByPaddingToLength:4096 withString:@"é" startingAtIndex:0];
        assert(![w.hybrid activateControl:@"query" value:longText]);
        assert(![w.hybrid activateControl:@"disabled" value:@"false"]);
        assert(![w.hybrid activateControl:@"theme" value:@"Unknown"]);
        assert(![w.hybrid activateControl:@"unknown" value:@""]);
        assert([w.hybrid activateControl:@"pinned" value:@""]);
        assert(toggle.state == NSControlStateValueOff);
        [app open:@"second"];
        CapWindow *other = app.windows[@"second"];
        assert(other.window.titleVisibility == NSWindowTitleHidden && other.window.contentView == other.view);
        [app apply:@[@{@"op": @"control", @"window": @"main", @"name": @"alias", @"data": @"Fran"},
                     @{@"op": @"control", @"window": @"main", @"name": @"disabled", @"data": @"false"}]];
        assert([author.stringValue isEqual:@"Fran"]);
        if (author.currentEditor) assert([author.currentEditor.string isEqual:@"Fran"]);
        assert([[w.hybrid valueForControl:@"disabled"] isEqual:@"false"]);
        assert([[other.hybrid valueForControl:@"alias"] isEqual:@"Robin"]);
        assert(!other.hybrid.settings);
        assert(app.events.count == 6);
        [w.window close];
        assert(!panel.visible);
        [add performClick:nil];
        assert(app.events.count == 6);
        [menu performActionForItemAtIndex:index];
        assert(other.hybrid.settings.visible);
        NSPanel *secondPanel = other.hybrid.settings;
        [secondPanel close];
        [menu performActionForItemAtIndex:index];
        assert(secondPanel.visible && secondPanel == other.hybrid.settings);
        [other.window close];
        assert(!app.windows.count);
        puts("macOS hybrid control tests passed");
    }
    return 0;
}
