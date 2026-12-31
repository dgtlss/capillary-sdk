#if CAP_HYBRID
#import "Desktop.h"

// Apply the same UTF-8 byte limit on typing, paste and smoke input as Blood does.
static BOOL validText(NSString *text) {
    return [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= 4096 &&
        ![text containsString:@"\0"] && ![text containsString:@"\n"] && ![text containsString:@"\r"];
}

@interface CapTextFormatter : NSFormatter
@end
@implementation CapTextFormatter
- (NSString *)stringForObjectValue:(id)value { return value; }
- (BOOL)getObjectValue:(id *)value forString:(NSString *)text errorDescription:(NSString **)error {
    if (value) *value = text;
    return validText(text);
}
- (BOOL)isPartialStringValid:(NSString *)text newEditingString:(NSString **)newText errorDescription:(NSString **)error {
    return validText(text);
}
@end

// One state source per control, including while a panel or toolbar item is hidden.
@interface CapControl : NSObject <NSTextFieldDelegate, NSMenuItemValidation>
@property (weak) CapWindow *owner;
@property (strong) NSDictionary *spec;
@property (readonly) NSControl *view;
@end

@implementation CapControl {
    NSControl *_view;
}
- (instancetype)initWithWindow:(CapWindow *)owner spec:(NSDictionary *)spec {
    if (!(self = [super init])) return nil;
    _owner = owner;
    _spec = spec;
    return self;
}

// A change to one hidden setting should not construct its panel or siblings.
- (NSControl *)view {
    if (_view) return _view;
    NSDictionary *spec = _spec;
    NSString *kind = spec[@"kind"], *label = spec[@"label"];
    if ([kind isEqual:@"button"]) {
        _view = [NSButton buttonWithTitle:label target:self action:@selector(changed:)];
    } else if ([kind isEqual:@"toggle"]) {
        _view = [NSButton checkboxWithTitle:label target:self action:@selector(changed:)];
    } else if ([kind isEqual:@"select"]) {
        NSPopUpButton *popup = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
        [popup addItemsWithTitles:spec[@"items"]];
        popup.target = self;
        popup.action = @selector(changed:);
        _view = popup;
    } else {
        NSTextField *field = [kind isEqual:@"search"] ? [NSSearchField new] : [NSTextField new];
        field.placeholderString = label;
        field.usesSingleLineMode = YES;
        field.formatter = [CapTextFormatter new];
        field.delegate = self;
        _view = field;
    }
    _view.identifier = spec[@"id"];
    _view.accessibilityLabel = label;
    _view.toolTip = label;
    _view.enabled = [spec[@"enabled"] boolValue];
    [self setString:spec[@"value"]];
    [_view sizeToFit];
    return _view;
}

- (NSString *)value {
    NSString *kind = self.spec[@"kind"];
    if ([kind isEqual:@"button"]) return @"";
    if ([kind isEqual:@"toggle"]) return [(NSButton *)self.view state] == NSControlStateValueOn ? @"true" : @"false";
    if ([kind isEqual:@"select"]) return [(NSPopUpButton *)self.view titleOfSelectedItem] ?: @"";
    return self.view.stringValue;
}

- (BOOL)setString:(NSString *)value {
    NSString *kind = self.spec[@"kind"];
    if ([kind isEqual:@"button"]) return !value.length;
    if ([kind isEqual:@"toggle"]) {
        if (![value isEqual:@"true"] && ![value isEqual:@"false"]) return NO;
        [(NSButton *)self.view setState:[value isEqual:@"true"] ? NSControlStateValueOn : NSControlStateValueOff];
    } else if ([kind isEqual:@"select"]) {
        if (![self.spec[@"items"] containsObject:value]) return NO;
        [(NSPopUpButton *)self.view selectItemWithTitle:value];
    } else if (![self.view.stringValue isEqual:value]) {
        if (!validText(value)) return NO;
        self.view.stringValue = value;
    }
    return YES;
}

- (void)changed:(id)sender {
    CapWindow *owner = self.owner;
    CapApp *app = owner.app;
    if (!self.view.enabled || !app || app.windows[owner.identifier] != owner) return;
    NSString *json = CapJSON(self.value);
    NSUInteger bytes = [json lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    if (!bytes || !cap_reserve(&app->budget, bytes)) return;
    [app send:CAP_CONTROL from:owner name:self.spec[@"id"] json:json reply:^(NSString *result) {
        cap_complete(&app->budget, bytes);
    }];
}

- (void)controlTextDidChange:(NSNotification *)note {
    [self changed:note.object];
}

// A custom toolbar view needs a menu equivalent when AppKit moves it into overflow.
- (NSMenuItem *)overflowItem {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:self.spec[@"label"] action:@selector(overflow:) keyEquivalent:@""];
    item.target = self;
    item.enabled = self.view.enabled;
    if ([self.spec[@"kind"] isEqual:@"select"]) {
        item.submenu = [NSMenu new];
        for (NSString *title in self.spec[@"items"])
            [item.submenu addItemWithTitle:title action:@selector(overflow:) keyEquivalent:@""].target = self;
    }
    return item;
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if ([self.spec[@"kind"] isEqual:@"toggle"]) item.state = [(NSButton *)self.view state];
    if ([self.spec[@"kind"] isEqual:@"select"]) item.state = [self.value isEqual:item.title];
    return self.view.enabled;
}

- (void)overflow:(NSMenuItem *)item {
    if (!self.view.enabled) return;
    if ([self.spec[@"kind"] isEqual:@"select"]) {
        if ([self setString:item.title]) [self changed:item];
    } else if ([self.view isKindOfClass:NSTextField.class]) {
        NSAlert *prompt = [NSAlert new];
        prompt.messageText = self.spec[@"label"];
        NSTextField *field = [NSTextField textFieldWithString:self.value];
        field.formatter = self.view.formatter;
        field.frame = NSMakeRect(0, 0, 260, 24);
        prompt.accessoryView = field;
        [prompt addButtonWithTitle:@"OK"];
        [prompt addButtonWithTitle:@"Cancel"];
        prompt.window.initialFirstResponder = field;
        [prompt beginSheetModalForWindow:self.owner.window completionHandler:^(NSModalResponse result) {
            if (result == NSAlertFirstButtonReturn && [self setString:field.stringValue]) [self changed:field];
        }];
    } else [self.view performClick:nil];
}
@end

@interface CapForm : NSStackView
@end
@implementation CapForm
- (BOOL)isFlipped { return YES; }
@end

// Keep app-defined IDs distinct from AppKit's built-in toolbar item identifiers.
static NSString *const toolbarPrefix = @"Capillary.";

@interface CapHybrid () <NSToolbarDelegate>
@property (strong) NSMutableDictionary<NSString *, CapControl *> *controls;
@property (strong) NSArray<NSString *> *toolbarIDs;
@property (strong) NSArray *settingsSpecs;
@end

@implementation CapHybrid
- (NSScrollView *)form:(NSArray *)specs {
    CapForm *stack = [CapForm new];
    stack.orientation = NSUserInterfaceLayoutOrientationVertical;
    stack.alignment = NSLayoutAttributeLeading;
    stack.edgeInsets = NSEdgeInsetsMake(16, 16, 16, 16);
    stack.spacing = 12;
    stack.detachesHiddenViews = NO;
    for (NSDictionary *spec in specs) {
        NSControl *view = self.controls[spec[@"id"]].view;
        if ([view isKindOfClass:NSTextField.class] || [spec[@"kind"] isEqual:@"select"]) {
            NSTextField *label = [NSTextField labelWithString:spec[@"label"]];
            label.lineBreakMode = NSLineBreakByTruncatingTail;
            [stack addArrangedSubview:label];
            [stack setCustomSpacing:4 afterView:label];
        }
        [stack addArrangedSubview:view];
        [view.widthAnchor constraintEqualToAnchor:stack.widthAnchor constant:-32].active = YES;
    }
    NSScrollView *scroll = [NSScrollView new];
    scroll.drawsBackground = NO;
    scroll.hasVerticalScroller = YES;
    scroll.autohidesScrollers = YES;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.documentView = stack;
    [stack.widthAnchor constraintEqualToAnchor:scroll.contentView.widthAnchor].active = YES;
    return scroll;
}

- (instancetype)initWithWindow:(CapWindow *)owner definition:(NSDictionary *)definition {
    if (!(self = [super init])) return nil;
    _controls = [NSMutableDictionary dictionary];
    for (NSString *area in @[@"toolbar", @"sidebar", @"settings"]) {
        for (NSDictionary *spec in definition[area])
            _controls[spec[@"id"]] = [[CapControl alloc] initWithWindow:owner spec:spec];
    }
    NSWindow *window = owner.window;
    NSSize size = owner.view.frame.size;
    if ([definition[@"titlebar"] isEqual:@"unified"]) window.toolbarStyle = NSWindowToolbarStyleUnified;
    if ([definition[@"titlebar"] isEqual:@"hidden"]) {
        window.titleVisibility = NSWindowTitleHidden;
        window.titlebarAppearsTransparent = YES;
        window.titlebarSeparatorStyle = NSTitlebarSeparatorStyleNone;
    }
    NSView *content = owner.view;
    if ([definition[@"vibrancy"] boolValue]) {
        NSVisualEffectView *background = [[NSVisualEffectView alloc] initWithFrame:content.frame];
        background.material = NSVisualEffectMaterialUnderWindowBackground;
        background.blendingMode = NSVisualEffectBlendingModeBehindWindow;
        owner.view.underPageBackgroundColor = NSColor.clearColor;
        content.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        [background addSubview:content];
        content = background;
    }

    NSMutableArray *items = [NSMutableArray array];
    if ([definition[@"sidebar"] count]) {
        NSViewController *sidebar = [NSViewController new], *main = [NSViewController new];
        sidebar.view = [self form:definition[@"sidebar"]];
        sidebar.view.frame = NSMakeRect(0, 0, 220, size.height);
        main.view = content;
        NSSplitViewController *split = [NSSplitViewController new];
        split.splitView.vertical = YES;
        NSSplitViewItem *side = [NSSplitViewItem sidebarWithViewController:sidebar];
        side.minimumThickness = 160;
        side.maximumThickness = 340;
        side.preferredThicknessFraction = 0.25;
        [split addSplitViewItem:side];
        NSSplitViewItem *body = [NSSplitViewItem splitViewItemWithViewController:main];
        body.minimumThickness = window.contentMinSize.width;
        [split addSplitViewItem:body];
        window.contentViewController = split;
        size.width += split.view.frame.size.width - main.view.frame.size.width;
        [items addObject:NSToolbarToggleSidebarItemIdentifier];
        [items addObject:NSToolbarSidebarTrackingSeparatorItemIdentifier];
    } else window.contentView = content;

    for (NSDictionary *spec in definition[@"toolbar"]) {
        NSControl *view = _controls[spec[@"id"]].view;
        if ([view isKindOfClass:NSTextField.class]) [view.widthAnchor constraintEqualToConstant:180].active = YES;
        [items addObject:[toolbarPrefix stringByAppendingString:spec[@"id"]]];
    }
    if (items.count) {
        _toolbarIDs = items;
        NSToolbar *toolbar = [[NSToolbar alloc] initWithIdentifier:owner.identifier];
        toolbar.displayMode = NSToolbarDisplayModeIconOnly;
        toolbar.delegate = self;
        window.toolbar = toolbar;
        // Setting a content controller can resize the window. Blood sizes the webview.
        [window setContentSize:size];
        [window center];
    }

    _settingsSpecs = definition[@"settings"];
    return self;
}

- (void)showSettings {
    if (!_settingsSpecs.count) return;
    if (!_settings) {
        NSScrollView *form = [self form:_settingsSpecs];
        CGFloat height = MIN(500, MAX(120, form.documentView.fittingSize.height));
        _settings = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 380, height)
            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable
            backing:NSBackingStoreBuffered defer:NO];
        _settings.title = @"Settings";
        _settings.releasedWhenClosed = NO;
        _settings.contentMinSize = NSMakeSize(260, 120);
        _settings.contentView = form;
        [_settings center];
    }
    [_settings makeKeyAndOrderFront:nil];
}

- (NSArray *)toolbarAllowedItemIdentifiers:(NSToolbar *)toolbar { return self.toolbarIDs; }
- (NSArray *)toolbarDefaultItemIdentifiers:(NSToolbar *)toolbar { return self.toolbarIDs; }
- (NSToolbarItem *)toolbar:(NSToolbar *)toolbar itemForItemIdentifier:(NSString *)identifier
        willBeInsertedIntoToolbar:(BOOL)insert {
    if (![identifier hasPrefix:toolbarPrefix]) return nil;
    CapControl *control = self.controls[[identifier substringFromIndex:toolbarPrefix.length]];
    NSToolbarItem *item = [[NSToolbarItem alloc] initWithItemIdentifier:identifier];
    item.label = item.paletteLabel = control.spec[@"label"];
    item.autovalidates = NO;
    item.view = control.view;
    item.enabled = control.view.enabled;
    item.menuFormRepresentation = [control overflowItem];
    return item;
}

- (void)update:(NSString *)identifier value:(NSString *)value {
    [self.controls[identifier] setString:value];
}

#if CAP_TEST
- (NSString *)valueForControl:(NSString *)identifier {
    return self.controls[identifier].value;
}

- (BOOL)activateControl:(NSString *)identifier value:(NSString *)value {
    CapControl *control = self.controls[identifier];
    if (!control.view.enabled) return NO;
    if ([control.spec[@"kind"] isEqual:@"toggle"] && !value.length)
        value = [control.value isEqual:@"true"] ? @"false" : @"true";
    if (![control setString:value]) return NO;
    [control changed:control.view];
    return YES;
}
#endif
@end
#endif
