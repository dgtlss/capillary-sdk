#import <AppKit/AppKit.h>
#include "runtime.h"

#if CAP_TEST
static CFTimeInterval started;
#endif

static id decode(NSData *data) {
    return data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
}

static NSData *encode(id value) {
    return [NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingFragmentsAllowed error:nil];
}

static BOOL validText(NSString *text) {
    return [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= 4096 &&
        ![text containsString:@"\0"] && ![text containsString:@"\n"] && ![text containsString:@"\r"];
}

@interface PlainFormatter : NSFormatter
@end
@implementation PlainFormatter
- (NSString *)stringForObjectValue:(id)value { return value; }
- (BOOL)getObjectValue:(id *)value forString:(NSString *)text errorDescription:(NSString **)error {
    if (value) *value = text;
    return validText(text);
}
- (BOOL)isPartialStringValid:(NSString *)text newEditingString:(NSString **)newText errorDescription:(NSString **)error {
    return validText(text);
}
@end

@interface PlainStack : NSStackView
@end
@implementation PlainStack
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstResponder { return YES; }
@end

// Keep every integer reachable even when AppKit chooses a coarser key increment.
@interface PlainSlider : NSSlider
@end
@implementation PlainSlider
- (void)keyDown:(NSEvent *)event {
    NSString *key = event.charactersIgnoringModifiers;
    if (self.enabled && key.length == 1 && !(event.modifierFlags &
            (NSEventModifierFlagControl | NSEventModifierFlagCommand | NSEventModifierFlagOption))) {
        unichar code = [key characterAtIndex:0];
        if (code == NSLeftArrowFunctionKey || code == NSRightArrowFunctionKey) {
            BOOL forward = code == NSRightArrowFunctionKey;
            if (self.userInterfaceLayoutDirection == NSUserInterfaceLayoutDirectionRightToLeft) forward = !forward;
            NSInteger next = self.integerValue + (forward ? 1 : -1);
            if (next >= self.minValue && next <= self.maxValue) {
                self.integerValue = next;
                [self sendAction:self.action to:self.target];
            }
            return;
        }
    }
    [super keyDown:event];
}
@end

@interface PlainList : NSTableView
@property (strong) NSArray<NSString *> *items;
@property BOOL updating;
@end
@implementation PlainList
- (void)keyDown:(NSEvent *)event {
    if (self.doubleAction && (event.keyCode == 36 || event.keyCode == 76)) {
        [self sendAction:self.doubleAction to:self.target];
    } else [super keyDown:event];
}
@end

@class PlainWindow;
@interface PlainApp : NSObject <NSApplicationDelegate, NSMenuItemValidation>
@property uint64_t session;
@property (strong) NSDictionary *spec;
@property (strong) NSMutableDictionary<NSString *, PlainWindow *> *windows;
@property (strong) NSMutableArray *events;
@property BOOL dispatching;
@property BOOL terminating;
#if CAP_DEV
@property (strong) dispatch_source_t pipe;
#endif
- (void)send:(enum cap_kind)kind from:(PlainWindow *)source name:(NSString *)name value:(NSString *)value;
@end

@interface PlainWindow : NSObject <NSWindowDelegate, NSTextFieldDelegate, NSTextViewDelegate, NSTableViewDelegate, NSTableViewDataSource>
@property (weak) PlainApp *app;
@property (strong) NSWindow *window;
@property (strong) NSPanel *settings;
@property (strong) NSString *identifier;
@property (strong) NSMutableDictionary<NSString *, NSView *> *views;
@property (strong) NSMutableDictionary<NSString *, NSString *> *kinds;
@property (strong) NSMutableDictionary<NSString *, NSTextField *> *readouts;
@property (strong) NSMutableDictionary<NSString *, NSString *> *submits;
@end

@implementation PlainWindow
- (NSString *)value:(NSString *)name {
    NSString *kind = self.kinds[name];
    if ([kind isEqual:@"heading"]) return @"";
    if ([kind isEqual:@"editor"] || [kind isEqual:@"memo"]) return [[(NSTextView *)self.views[name] string] copy];
    if ([kind isEqual:@"list"]) {
        PlainList *list = (PlainList *)self.views[name];
        return list.selectedRow < 0 ? @"" : list.items[list.selectedRow];
    }
    if ([kind isEqual:@"progress"]) return @(lround([(NSProgressIndicator *)self.views[name] doubleValue])).stringValue;
    NSControl *view = (NSControl *)self.views[name];
    if ([kind isEqual:@"slider"]) return @(lround(view.doubleValue)).stringValue;
    if ([kind isEqual:@"toggle"]) return [(NSButton *)view state] == NSControlStateValueOn ? @"true" : @"false";
    if ([kind isEqual:@"select"]) return [(NSPopUpButton *)view titleOfSelectedItem];
    return [kind isEqual:@"button"] ? @"" : view.stringValue;
}

- (void)update:(NSString *)name value:(NSString *)value {
    NSString *kind = self.kinds[name];
    if ([kind isEqual:@"heading"]) return;
    if ([kind isEqual:@"editor"] || [kind isEqual:@"memo"]) {
        NSTextView *editor = (NSTextView *)self.views[name];
        if (![editor.string isEqual:value]) {
            editor.string = value;
            [editor.undoManager removeAllActionsWithTarget:editor];
            [editor scrollRangeToVisible:NSMakeRange(0, 0)];
        }
        return;
    }
    if ([kind isEqual:@"list"]) {
        PlainList *list = (PlainList *)self.views[name];
        NSUInteger row = [list.items indexOfObject:value];
        if (list.selectedRow == (NSInteger)row) return;
        list.updating = YES;
        [list selectRowIndexes:[NSIndexSet indexSetWithIndex:row] byExtendingSelection:NO];
        [list scrollRowToVisible:row];
        list.updating = NO;
        return;
    }
    if (self.readouts[name]) self.readouts[name].stringValue = [value stringByAppendingString:@"%"];
    if ([kind isEqual:@"progress"]) {
        [(NSProgressIndicator *)self.views[name] setDoubleValue:value.doubleValue];
        return;
    }
    NSControl *view = (NSControl *)self.views[name];
    if ([kind isEqual:@"toggle"]) [(NSButton *)view setState:[value isEqual:@"true"] ? NSControlStateValueOn : NSControlStateValueOff];
    else if ([kind isEqual:@"select"]) [(NSPopUpButton *)view selectItemWithTitle:value];
    else if ([kind isEqual:@"slider"]) view.integerValue = value.integerValue;
    else if (![kind isEqual:@"button"] && ![view.stringValue isEqual:value]) view.stringValue = value;
}

- (void)changed:(NSControl *)view {
    if ([view isKindOfClass:NSSlider.class]) {
        view.integerValue = lround(view.doubleValue);
        self.readouts[view.identifier].stringValue = [@(view.integerValue).stringValue stringByAppendingString:@"%"];
    }
    if (view.enabled && self.app.windows[self.identifier] == self)
        [self.app send:CAP_CONTROL from:self name:view.identifier value:[self value:view.identifier]];
}

- (void)controlTextDidChange:(NSNotification *)note { [self changed:note.object]; }

- (void)submit:(NSControl *)sender {
    NSString *target = self.submits[sender.identifier];
    if (target && sender.enabled && self.app.windows[self.identifier] == self)
        [self.app send:CAP_CONTROL from:self name:target value:@""];
}

- (BOOL)control:(NSControl *)control textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    if (command != @selector(insertNewline:) || !self.submits[control.identifier]) return NO;
    [self submit:control];
    return YES;
}

- (NSInteger)numberOfRowsInTableView:(NSTableView *)table {
    return ((PlainList *)table).items.count;
}

- (NSView *)tableView:(NSTableView *)table viewForTableColumn:(NSTableColumn *)column row:(NSInteger)row {
    return [NSTextField labelWithString:((PlainList *)table).items[row]];
}

- (void)tableViewSelectionDidChange:(NSNotification *)note {
    PlainList *list = note.object;
    if (!list.updating && list.selectedRow >= 0) [self changed:list];
}

- (BOOL)textView:(NSTextView *)editor doCommandBySelector:(SEL)command {
    if (command == @selector(insertTab:)) [editor.window selectNextKeyView:editor];
    else if (command == @selector(insertBacktab:)) [editor.window selectPreviousKeyView:editor];
    else return NO;
    return YES;
}

- (BOOL)textView:(NSTextView *)editor shouldChangeTextInRange:(NSRange)range replacementString:(NSString *)text {
    if (!text) return YES;
    if ([text containsString:@"\0"] || [text containsString:@"\r"] || text.length > 4096) return NO;
    NSString *next = [editor.string stringByReplacingCharactersInRange:range withString:text];
    return [next lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= 4096;
}

- (void)textDidChange:(NSNotification *)note {
    NSTextView *editor = note.object;
    if (editor.editable && self.app.windows[self.identifier] == self)
        [self.app send:CAP_CONTROL from:self name:editor.identifier value:[editor.string copy]];
}

- (NSView *)widget:(NSDictionary *)spec {
    NSString *kind = spec[@"kind"], *name = spec[@"id"], *label = spec[@"label"];
    if ([kind isEqual:@"dropdown"]) kind = @"select";
    NSView *view;
    NSScrollView *scroll = nil;
    if ([spec[@"submit"] length]) self.submits[name] = spec[@"submit"];
    if ([kind isEqual:@"heading"]) {
        NSTextField *heading = [NSTextField wrappingLabelWithString:label];
        heading.font = [NSFont boldSystemFontOfSize:14];
        view = heading;
    } else if ([kind isEqual:@"list"] || [kind isEqual:@"editor"] || [kind isEqual:@"memo"]) {
        scroll = [NSScrollView new];
        scroll.borderType = NSBezelBorder;
        scroll.hasVerticalScroller = YES;
        scroll.autohidesScrollers = YES;
        [scroll.heightAnchor constraintEqualToConstant:[spec[@"height"] doubleValue] ?: 144].active = YES;
        if ([kind isEqual:@"list"]) {
            PlainList *list = [PlainList new];
            list.items = spec[@"items"];
            list.headerView = nil;
            list.allowsEmptySelection = NO;
            list.style = NSTableViewStyleFullWidth;
            list.rowHeight = 23;
            list.columnAutoresizingStyle = NSTableViewUniformColumnAutoresizingStyle;
            NSTableColumn *column = [[NSTableColumn alloc] initWithIdentifier:name];
            column.resizingMask = NSTableColumnAutoresizingMask;
            [list addTableColumn:column];
            list.delegate = self;
            list.dataSource = self;
            list.target = self;
            if (self.submits[name]) list.doubleAction = @selector(submit:);
            view = list;
        } else {
            NSTextView *editor = [NSTextView new];
            editor.richText = NO;
            editor.allowsUndo = YES;
            editor.editable = [kind isEqual:@"editor"] && [spec[@"enabled"] boolValue];
            editor.selectable = [spec[@"enabled"] boolValue];
            editor.font = [NSFont systemFontOfSize:NSFont.systemFontSize];
            editor.textContainerInset = NSMakeSize(3, 6);
            editor.autoresizingMask = NSViewWidthSizable;
            editor.verticallyResizable = YES;
            editor.horizontallyResizable = NO;
            editor.textContainer.widthTracksTextView = YES;
            editor.delegate = self;
            view = editor;
        }
        scroll.documentView = view;
    } else if ([kind isEqual:@"button"]) {
        view = [NSButton buttonWithTitle:label target:self action:@selector(changed:)];
    } else if ([kind isEqual:@"toggle"]) {
        view = [NSButton checkboxWithTitle:label target:self action:@selector(changed:)];
    } else if ([kind isEqual:@"select"]) {
        NSPopUpButton *popup = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
        [popup addItemsWithTitles:spec[@"items"]];
        popup.target = self;
        popup.action = @selector(changed:);
        view = popup;
    } else if ([kind isEqual:@"slider"]) {
        PlainSlider *slider = [PlainSlider new];
        slider.minValue = 0;
        slider.maxValue = 100;
        slider.continuous = YES;
        slider.target = self;
        slider.action = @selector(changed:);
        view = slider;
    } else if ([kind isEqual:@"progress"]) {
        NSProgressIndicator *bar = [NSProgressIndicator new];
        bar.indeterminate = NO;
        bar.minValue = 0;
        bar.maxValue = 100;
        view = bar;
    } else if ([kind isEqual:@"label"]) {
        NSTextField *output = [NSTextField wrappingLabelWithString:@""];
        output.font = [NSFont monospacedDigitSystemFontOfSize:19 weight:NSFontWeightMedium];
        output.selectable = YES;
        view = output;
    } else {
        NSTextField *field = [kind isEqual:@"search"] ? [NSSearchField new] : [NSTextField new];
        field.usesSingleLineMode = YES;
        field.formatter = [PlainFormatter new];
        field.delegate = self;
        field.placeholderString = label;
        view = field;
    }
    view.identifier = name;
    view.accessibilityLabel = label;
    // Cell-backed controls expose the cell to VoiceOver, skipping the outer view.
    [NSAccessibilityUnignoredDescendant(view) setAccessibilityLabel:label];
    if ([view isKindOfClass:NSControl.class]) [(NSControl *)view setEnabled:[spec[@"enabled"] boolValue]];
    view.toolTip = label;
    if ([kind isEqual:@"slider"] || [kind isEqual:@"progress"]) {
        NSTextField *readout = [NSTextField labelWithString:@""];
        readout.font = [NSFont monospacedDigitSystemFontOfSize:NSFont.systemFontSize weight:NSFontWeightRegular];
        // The native widget already exposes this value.
        [NSAccessibilityUnignoredDescendant(readout) setAccessibilityElement:NO];
        self.readouts[name] = readout;
    }
    self.views[name] = view;
    self.kinds[name] = kind;
    [self update:name value:spec[@"value"]];
    return scroll ?: view;
}

// Intrinsic control heights and a flipped scroll document keep long forms keyboard-accessible.
- (NSScrollView *)form:(NSArray *)groups {
    PlainStack *stack = [PlainStack new];
    stack.orientation = NSUserInterfaceLayoutOrientationVertical;
    stack.alignment = NSLayoutAttributeLeading;
    stack.spacing = 15;
    stack.edgeInsets = NSEdgeInsetsMake(20, 22, 20, 22);
    stack.detachesHiddenViews = NO;
    void (^add)(NSView *) = ^(NSView *view) {
        [stack addArrangedSubview:view];
        [view.widthAnchor constraintEqualToAnchor:stack.widthAnchor constant:-44].active = YES;
        [view setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    };
    for (NSArray *group in groups) {
        if (!group.count) continue;
        if (stack.arrangedSubviews.count) {
            NSBox *separator = [NSBox new];
            separator.boxType = NSBoxSeparator;
            add(separator);
        }
        NSStackView *row = nil;
        NSString *rowID = nil;
        for (NSDictionary *spec in group) {
            NSString *kind = spec[@"kind"], *name = spec[@"id"];
            NSView *view = [self widget:spec];
            NSString *next = spec[@"row"];
            if (!next.length) row = nil;
            else if (![rowID isEqual:next]) {
                row = [NSStackView new];
                row.orientation = NSUserInterfaceLayoutOrientationHorizontal;
                row.distribution = NSStackViewDistributionFillEqually;
                row.alignment = NSLayoutAttributeTop;
                row.spacing = 14;
                add(row);
            }
            rowID = next;
            NSView *cell = view;
            if ([kind isEqual:@"button"] && !row) {
                cell = [NSStackView stackViewWithViews:@[[NSView new], view]];
                [view setContentHuggingPriority:NSLayoutPriorityRequired forOrientation:NSLayoutConstraintOrientationHorizontal];
            } else if (![kind isEqual:@"toggle"] && ![kind isEqual:@"button"] && ![kind isEqual:@"heading"]) {
                NSTextField *label = [NSTextField wrappingLabelWithString:spec[@"label"]];
                label.textColor = NSColor.secondaryLabelColor;
                id fieldElement = NSAccessibilityUnignoredDescendant(self.views[name]);
                id captionElement = NSAccessibilityUnignoredDescendant(label);
                [fieldElement setAccessibilityTitleUIElement:captionElement];
                [captionElement setAccessibilityServesAsTitleForUIElements:@[fieldElement]];
                NSTextField *readout = self.readouts[name];
                NSView *caption = label;
                if (readout) {
                    NSStackView *line = [NSStackView stackViewWithViews:@[label, [NSView new], readout]];
                    line.alignment = NSLayoutAttributeFirstBaseline;
                    caption = line;
                }
                NSStackView *field = [NSStackView stackViewWithViews:@[caption, view]];
                field.orientation = NSUserInterfaceLayoutOrientationVertical;
                field.alignment = NSLayoutAttributeLeading;
                field.spacing = 4;
                for (NSView *child in field.arrangedSubviews) {
                    [child.widthAnchor constraintEqualToAnchor:field.widthAnchor].active = YES;
                    [child setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
                }
                cell = field;
            }
            if (row) {
                [cell setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
                [row addArrangedSubview:cell];
            } else add(cell);
        }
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

- (instancetype)initWithApp:(PlainApp *)app spec:(NSDictionary *)spec {
    if (!(self = [super init])) return nil;
    _app = app;
    _identifier = spec[@"id"];
    _views = [NSMutableDictionary dictionary];
    _kinds = [NSMutableDictionary dictionary];
    _readouts = [NSMutableDictionary dictionary];
    _submits = [NSMutableDictionary dictionary];
    NSWindowStyleMask mask = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable;
    if ([spec[@"resizable"] boolValue]) mask |= NSWindowStyleMaskResizable;
    NSRect frame = NSMakeRect(0, 0, [spec[@"width"] doubleValue], [spec[@"height"] doubleValue]);
    _window = [[NSWindow alloc] initWithContentRect:frame styleMask:mask backing:NSBackingStoreBuffered defer:NO];
    _window.title = spec[@"title"];
    _window.releasedWhenClosed = NO;
    _window.contentMinSize = NSMakeSize([spec[@"min_width"] doubleValue], [spec[@"min_height"] doubleValue]);
    _window.delegate = self;
    if ([spec[@"titlebar"] isEqual:@"hidden"]) {
        _window.titleVisibility = NSWindowTitleHidden;
        _window.titlebarAppearsTransparent = YES;
    }
    NSScrollView *form = [self form:@[spec[@"toolbar"], spec[@"sidebar"], spec[@"controls"]]];
    if ([spec[@"vibrancy"] boolValue]) {
        NSVisualEffectView *background = [[NSVisualEffectView alloc] initWithFrame:frame];
        background.material = NSVisualEffectMaterialUnderWindowBackground;
        form.frame = background.bounds;
        form.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        [background addSubview:form];
        _window.contentView = background;
    } else _window.contentView = form;
    [_window center];
    // Invite a Tab or click before starting AppKit's field editor and input services.
    _window.initialFirstResponder = form.documentView;
    _window.autorecalculatesKeyViewLoop = YES;
    [_window recalculateKeyViewLoop];
    if ([spec[@"settings"] count]) {
        NSWindowStyleMask panelMask = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable;
        _settings = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 380, 300)
            styleMask:panelMask backing:NSBackingStoreBuffered defer:NO];
        _settings.releasedWhenClosed = NO;
        _settings.title = @"Settings";
        _settings.contentMinSize = NSMakeSize(260, 120);
        _settings.contentView = [self form:@[spec[@"settings"]]];
        [_settings center];
    }
    return self;
}

- (void)windowDidBecomeKey:(NSNotification *)note { [self.app send:CAP_FOCUSED from:self name:@"" value:nil]; }
- (void)windowDidResignKey:(NSNotification *)note { [self.app send:CAP_BLURRED from:self name:@"" value:nil]; }
- (void)windowWillClose:(NSNotification *)note {
    PlainApp *app = self.app;
    [self.settings close];
    [app.windows removeObjectForKey:self.identifier];
    [app send:CAP_CLOSED from:self name:@"" value:nil];
}
@end

static NSMenu *submenu(NSMenu *bar, NSString *name) {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:name];
    [bar addItemWithTitle:name action:nil keyEquivalent:@""].submenu = menu;
    return menu;
}

@implementation PlainApp
- (PlainWindow *)current {
    for (PlainWindow *owner in self.windows.allValues)
        if (owner.window == NSApp.keyWindow || (owner.settings && owner.settings == NSApp.keyWindow)) return owner;
    for (PlainWindow *owner in self.windows.allValues)
        if (owner.window == NSApp.mainWindow) return owner;
    return self.windows.allValues.firstObject;
}

- (void)command:(NSMenuItem *)sender {
    PlainWindow *owner = self.current;
    if (owner) [self send:CAP_MENU from:owner name:sender.representedObject value:nil];
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    return item.action == @selector(settings:) ? self.current.settings != nil : self.current != nil;
}

- (void)settings:(id)sender { [self.current.settings makeKeyAndOrderFront:nil]; }

- (void)menus {
    NSMenu *bar = NSApp.mainMenu;
    NSString *name = NSProcessInfo.processInfo.processName;
    NSMenu *app = submenu(bar, name);
    [app addItemWithTitle:[@"About " stringByAppendingString:name] action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    for (NSDictionary *window in self.spec[@"windows"]) if ([window[@"settings"] count]) {
        [app addItemWithTitle:@"Settings…" action:@selector(settings:) keyEquivalent:@","].target = self;
        break;
    }
    [app addItem:NSMenuItem.separatorItem];
    [app addItemWithTitle:[@"Hide " stringByAppendingString:name] action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"Hide Others" action:@selector(hideOtherApplications:) keyEquivalent:@"h"].keyEquivalentModifierMask =
        NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [app addItemWithTitle:@"Show All" action:@selector(unhideAllApplications:) keyEquivalent:@""];
    [app addItem:NSMenuItem.separatorItem];
    [app addItemWithTitle:[@"Quit " stringByAppendingString:name] action:@selector(terminate:) keyEquivalent:@"q"];
    NSMutableDictionary<NSString *, NSMenu *> *menus = [NSMutableDictionary dictionary];
    for (NSString *title in @[@"File", @"Edit", @"Window"]) menus[title] = submenu(bar, title);
    for (NSDictionary *item in self.spec[@"menu"]) {
        NSString *title = item[@"menu"], *key = item[@"key"];
        if (!menus[title]) menus[title] = submenu(bar, title);
        NSMenuItem *entry = [menus[title] addItemWithTitle:item[@"label"] action:@selector(command:)
            keyEquivalent:[item[@"shift"] boolValue] ? key.uppercaseString : key];
        entry.target = self;
        entry.representedObject = item[@"id"];
    }
    [menus[@"File"] addItemWithTitle:@"Close Window" action:@selector(performClose:) keyEquivalent:@"w"];
    NSMenu *edit = menus[@"Edit"];
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSApp.windowsMenu = menus[@"Window"];
    [NSApp.windowsMenu addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [NSApp.windowsMenu addItemWithTitle:@"Zoom" action:@selector(performZoom:) keyEquivalent:@""];
}

- (PlainWindow *)create:(NSDictionary *)spec {
    PlainWindow *owner = [[PlainWindow alloc] initWithApp:self spec:spec];
    self.windows[owner.identifier] = owner;
    return owner;
}

- (void)show:(PlainWindow *)owner {
    if (owner.window.miniaturized) [owner.window deminiaturize:nil];
#if CAP_TEST
    [owner.window orderBack:nil];
#else
#if CAP_DEV
    if (getenv("CAP_DEV_BACKGROUND")) { [owner.window orderBack:nil]; return; }
#endif
    [owner.window makeKeyAndOrderFront:nil];
#endif
}

- (void)open:(NSString *)identifier {
    PlainWindow *owner = self.windows[identifier];
    if (!owner) {
        for (NSDictionary *spec in self.spec[@"windows"]) if ([spec[@"id"] isEqual:identifier]) {
            owner = [self create:spec];
            [self send:CAP_READY from:owner name:@"" value:nil];
            break;
        }
    }
    if (owner && self.windows[identifier] == owner) [self show:owner];
}

- (void)apply:(NSArray *)effects {
    for (NSDictionary *effect in effects) {
        NSString *op = effect[@"op"], *identifier = effect[@"window"];
        PlainWindow *target = self.windows[identifier];
        if ([op isEqual:@"open"]) [self open:identifier];
        else if ([op isEqual:@"close"]) [target.window close];
        else if ([op isEqual:@"title"]) target.window.title = effect[@"data"];
        else if ([op isEqual:@"control"]) [target update:effect[@"name"] value:effect[@"data"]];
        else if ([op isEqual:@"quit"]) { [NSApp terminate:nil]; return; }
    }
}

// AppKit can synchronously emit focus/close notifications while applying a batch.
// Finish that batch before dispatching the next event to the shared Blood session.
- (void)send:(enum cap_kind)kind from:(PlainWindow *)source name:(NSString *)name value:(NSString *)value {
    if (self.terminating) return;
    [self.events addObject:@[@(kind), source ?: NSNull.null, name, value ?: NSNull.null]];
    if (self.dispatching) return;
    self.dispatching = YES;
    for (NSUInteger count = 0; self.events.count; count++) {
        if (count >= 1024) {
            fprintf(stderr, "Capillary: recursive native window effects\n");
            exit(1);
        }
        NSArray *event = self.events.firstObject;
        [self.events removeObjectAtIndex:0];
        PlainWindow *owner = event[1] == NSNull.null ? nil : event[1];
        NSString *identifier = owner.identifier ?: @"";
        enum cap_kind type = [event[0] intValue];
        if (owner && type != CAP_CLOSED && self.windows[identifier] != owner) continue;
        NSString *json = [[NSString alloc] initWithData:encode(event[3]) encoding:NSUTF8StringEncoding];
        cap_packet packet = cap_dispatch(self.session, type, identifier.UTF8String, [event[2] UTF8String], json.UTF8String);
        NSDictionary *result = packet.data ? decode([NSData dataWithBytes:packet.data length:packet.size]) : nil;
        BOOL batch = packet.tag == CAP_BATCH;
        cap_release(&packet);
        NSDictionary *reply = batch ? decode([result[@"reply"] dataUsingEncoding:NSUTF8StringEncoding]) : result;
        if (![reply[@"ok"] boolValue]) {
            fprintf(stderr, "Capillary: %s.%s: %s\n", identifier.UTF8String, [event[2] UTF8String],
                [reply[@"error"][@"message"] UTF8String] ?: "Blood handler failed");
#if CAP_TEST
            exit(1);
#endif
        } else if (batch) [self apply:result[@"effects"]];
    }
    self.dispatching = NO;
}

#if CAP_TEST
- (void)smoke:(PlainWindow *)owner {
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    double ready = (NSProcessInfo.processInfo.systemUptime - started) * 1000;
    NSString *folder = env[@"CAP_TEST_DIR"];
    NSArray *steps = decode([NSData dataWithContentsOfFile:[folder stringByAppendingPathComponent:@"steps.json"]]);
    if (!steps) steps = @[@{}];
    NSDictionary *roles = @{@"slider": NSAccessibilitySliderRole, @"progress": NSAccessibilityProgressIndicatorRole,
                            @"select": NSAccessibilityPopUpButtonRole, @"list": NSAccessibilityTableRole,
                            @"editor": NSAccessibilityTextAreaRole, @"memo": NSAccessibilityTextAreaRole};
    for (NSString *name in owner.views) {
        NSString *role = roles[owner.kinds[name]];
        if (!role) continue;
        NSView *view = owner.views[name];
        id element = NSAccessibilityUnignoredDescendant(view);
        if (![[element accessibilityRole] isEqual:role] ||
            ![[element accessibilityLabel] isEqual:view.toolTip] || ![element accessibilityTitleUIElement]) {
            fprintf(stderr, "Capillary: missing accessible role or caption for %s\n", name.UTF8String);
            exit(1);
        }
    }
    NSMutableArray *states = [NSMutableArray array];
    for (NSDictionary *step in steps) {
        NSString *name = step[@"control"];
        if (name) {
            NSString *kind = owner.kinds[name];
            if ([@[@"label", @"progress", @"memo", @"heading"] containsObject:kind]) exit(1);
            NSControl *view = (NSControl *)owner.views[name];
            if ([kind isEqual:@"editor"]) {
                NSTextView *editor = (NSTextView *)view;
                if (!editor.editable) exit(1);
                [editor insertText:step[@"value"] replacementRange:NSMakeRange(0, editor.string.length)];
            } else if (!view.enabled) exit(1);
            else if ([step[@"key"] isEqual:@"enter"]) {
                if (!owner.submits[name]) exit(1);
                NSEvent *key = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
                    modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
                    windowNumber:view.window.windowNumber context:nil characters:@"\r"
                    charactersIgnoringModifiers:@"\r" isARepeat:NO keyCode:36];
                if ([kind isEqual:@"list"]) [view keyDown:key];
                else {
                    if (![view.window makeFirstResponder:view] || !view.currentEditor) exit(1);
                    [view.currentEditor keyDown:key];
                    [view.window makeFirstResponder:owner.window.initialFirstResponder];
                }
            } else if (step[@"key"]) {
                if (![kind isEqual:@"slider"]) exit(1);
                BOOL right = [step[@"key"] isEqual:@"right"];
                unichar code = right ? NSRightArrowFunctionKey : NSLeftArrowFunctionKey;
                NSString *characters = [NSString stringWithCharacters:&code length:1];
                [view keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
                    modifierFlags:NSEventModifierFlagFunction timestamp:NSProcessInfo.processInfo.systemUptime
                    windowNumber:view.window.windowNumber context:nil characters:characters
                    charactersIgnoringModifiers:characters isARepeat:NO keyCode:right ? 124 : 123]];
            } else if ([kind isEqual:@"button"]) [view performClick:nil];
            else if ([kind isEqual:@"list"]) {
                PlainList *list = (PlainList *)view;
                NSUInteger index = [list.items indexOfObject:step[@"value"]];
                [list selectRowIndexes:[NSIndexSet indexSetWithIndex:index] byExtendingSelection:NO];
            } else {
                [owner update:name value:step[@"value"]];
                if ([view isKindOfClass:NSTextField.class]) {
                    [NSNotificationCenter.defaultCenter postNotificationName:NSControlTextDidChangeNotification object:view];
                } else [view sendAction:view.action to:view.target];
            }
        }
        if (self.windows[owner.identifier] != owner) exit(1);
        NSMutableDictionary *snapshot = [NSMutableDictionary dictionary];
        for (NSString *key in owner.views) snapshot[key] = [owner value:key];
        [states addObject:snapshot];
    }
    NSString *path = env[@"CAP_TEST_SNAPSHOT"];
    if (path.length) {
        NSView *content = owner.window.contentView;
        [content layoutSubtreeIfNeeded];
        [owner.window display];
        NSBitmapImageRep *bitmap = [content bitmapImageRepForCachingDisplayInRect:content.bounds];
        [content cacheDisplayInRect:content.bounds toBitmapImageRep:bitmap];
        // Offscreen caching omits the backing window, including behind translucent controls.
        [NSGraphicsContext saveGraphicsState];
        NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
        [owner.window.effectiveAppearance performAsCurrentDrawingAppearance:^{
            [NSColor.windowBackgroundColor setFill];
            NSRectFillUsingOperation(NSMakeRect(0, 0, bitmap.pixelsWide, bitmap.pixelsHigh), NSCompositingOperationDestinationOver);
        }];
        [NSGraphicsContext restoreGraphicsState];
        NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (![png writeToFile:path atomically:YES]) exit(1);
    }
    if (![encode(@{@"readyMs": @(ready), @"states": states}) writeToFile:[folder stringByAppendingPathComponent:@"result.json"] atomically:YES]) exit(1);
    [NSApp terminate:nil];
}
#endif

- (void)applicationDidFinishLaunching:(NSNotification *)note {
    self.events = [NSMutableArray array];
    self.windows = [NSMutableDictionary dictionary];
#if CAP_DEV
    if (getenv("CAP_DEV_ROOT")) {
        self.pipe = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, STDIN_FILENO, 0, dispatch_get_main_queue());
        dispatch_source_set_event_handler(self.pipe, ^{
            char bytes[32];
            if (read(STDIN_FILENO, bytes, sizeof bytes) == 0) [NSApp terminate:nil];
        });
        dispatch_resume(self.pipe);
    }
#endif
#if CAP_TEST
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    NSString *appearance = env[@"CAP_TEST_APPEARANCE"];
    if (appearance.length) NSApp.appearance = [NSAppearance appearanceNamed:
        [appearance isEqual:@"dark"] ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
#endif
    // Populate the preinstalled menu after AppKit customizes the launch menu.
    // On macOS 27 its automatic Edit items pull in WritingToolsUI and WebKit.
    dispatch_async(dispatch_get_main_queue(), ^{ [self menus]; });
    NSMutableArray<PlainWindow *> *initial = [NSMutableArray array];
    for (NSDictionary *spec in self.spec[@"windows"])
        if ([spec[@"visible"] boolValue]) [initial addObject:[self create:spec]];
    [self send:CAP_STARTED from:nil name:@"" value:nil];
    for (PlainWindow *owner in initial) {
        [self send:CAP_READY from:owner name:@"" value:nil];
        if (self.windows[owner.identifier] == owner) [self show:owner];
    }
#if CAP_TEST
    NSString *identifier = env[@"CAP_TEST_WINDOW"];
    if (!self.windows[identifier]) [self open:identifier];
    PlainWindow *owner = self.windows[identifier];
    if ([env[@"CAP_TEST_MINIMUM"] boolValue]) [owner.window setContentSize:owner.window.contentMinSize];
    dispatch_async(dispatch_get_main_queue(), ^{ [self smoke:owner]; });
#else
#if CAP_DEV
    if (!getenv("CAP_DEV_BACKGROUND"))
#endif
    [NSApp activate];
#endif
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return [self.spec[@"quit_on_last_close"] boolValue];
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)visible {
    if (!visible) for (NSDictionary *spec in self.spec[@"windows"])
        if ([spec[@"visible"] boolValue]) [self open:spec[@"id"]];
    return YES;
}

- (void)applicationWillTerminate:(NSNotification *)note {
    self.terminating = YES;
    cap_packet packet = cap_dispatch(self.session, CAP_QUITTING, "", "", "null");
    cap_release(&packet);
    cap_destroy(self.session);
    self.session = 0;
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
#if CAP_TEST
        started = NSProcessInfo.processInfo.systemUptime;
        if (argc == 1 && (!getenv("CAP_TEST_DIR") || !getenv("CAP_TEST_WINDOW"))) {
            fprintf(stderr, "Run this test executable with capillary smoke.\n");
            return 1;
        }
#endif
        PlainApp *app = [PlainApp new];
        cap_packet config;
        app.session = cap_create(&config);
        BOOL describe = argc == 2 && !strcmp(argv[1], "--capillary-describe");
        if (!app.session) {
            fprintf(stderr, "Capillary: %s\n", config.data ?: "could not start the Blood session");
            cap_release(&config);
            return 1;
        }
        if (describe) puts(config.data);
        else app.spec = decode([NSData dataWithBytes:config.data length:config.size]);
        cap_release(&config);
        if (!describe && app.spec) {
            NSApplication *application = NSApplication.sharedApplication;
            BOOL background = CAP_TEST || (CAP_DEV && getenv("CAP_DEV_BACKGROUND"));
            [application setActivationPolicy:background ? NSApplicationActivationPolicyAccessory : NSApplicationActivationPolicyRegular];
            application.delegate = app;
            application.mainMenu = [NSMenu new];
            [application run];
        }
        if (app.session) cap_destroy(app.session);
        return describe || app.spec ? 0 : 1;
    }
}
