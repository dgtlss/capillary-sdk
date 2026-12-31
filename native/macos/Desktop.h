#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import "runtime.h"
#import "files.h"
#if CAP_PRESENCE
#import <LocalAuthentication/LocalAuthentication.h>
#endif

@class CapWindow;
@class CapDesktop;
typedef void (^CapReply)(NSString *json);

NSString *CapJSON(id object);
NSString *CapOK(id value);
NSString *CapError(NSString *code, NSString *message);
NSString *CapAssetPath(NSURL *url);
NSString *CapStore(NSDictionary *operation, NSString *appID);

@interface CapAssets : NSObject <WKURLSchemeHandler>
- (instancetype)initWithRoot:(NSString *)root;
@end

#if CAP_HYBRID
@interface CapHybrid : NSObject
@property (readonly) NSPanel *settings;
- (void)showSettings;
- (instancetype)initWithWindow:(CapWindow *)window definition:(NSDictionary *)definition;
- (void)update:(NSString *)identifier value:(NSString *)value;
#if CAP_TEST
- (NSString *)valueForControl:(NSString *)identifier;
- (BOOL)activateControl:(NSString *)identifier value:(NSString *)value;
#endif
@end
#endif

@interface CapApp : NSObject <NSApplicationDelegate> {
@public
    cap_budget budget;
}
@property uint64_t session;
#if CAP_TEST
@property uint64_t stateStart;
@property uint64_t stateEnd;
#endif
@property (strong) NSDictionary *config;
@property (strong) NSDictionary *metadata;
@property (strong) NSString *bridge;
@property (strong) CapAssets *assets;
@property (strong) NSMutableDictionary<NSString *, CapWindow *> *windows;
@property (strong) dispatch_queue_t worker;
#if CAP_SERVICES
@property (strong) NSOperationQueue *background;
#endif
#if CAP_SPARKLE
- (void)checkForAppUpdate:(CapReply)reply;
#endif
@property BOOL terminating;
#if CAP_SCALARS
// Main-thread count of state work submitted but not yet delivered.
@property NSUInteger statePending;
#endif
#if CAP_DESKTOP
@property (strong) CapDesktop *desktop;
- (void)menuAction:(NSMenuItem *)sender;
#endif
#if CAP_DEV
@property (strong) dispatch_source_t control;
#endif
- (void)open:(NSString *)identifier;
- (void)send:(enum cap_kind)kind from:(CapWindow *)source name:(NSString *)name
        json:(NSString *)json reply:(CapReply)reply;
@end

@interface CapWindow : NSObject <NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply>
@property (weak) CapApp *app;
@property (strong) NSString *identifier;
@property (strong) NSString *page;
@property (strong) NSWindow *window;
@property (strong) WKWebView *view;
#if CAP_HYBRID
@property (strong) CapHybrid *hybrid;
#endif
@property (strong) NSSavePanel *filePanel;
@property (strong) NSAlert *messagePanel;
#if CAP_PRESENCE
@property BOOL presenceGranted;
@property (strong) LAContext *verification;
- (void)cancelVerification;
#endif
#if CAP_TEST
@property BOOL useTestFile;
@property uint64_t webviewStart;
@property uint64_t loadRequested;
@property uint64_t windowBuilt;
#endif
@property NSUInteger pending;
@property NSUInteger generation;
@property BOOL ready;
@property BOOL retried;
- (instancetype)initWithApp:(CapApp *)app definition:(NSDictionary *)definition;
- (void)receive:(NSString *)event json:(NSString *)json;
@end

@interface CapWindow (Operations)
- (void)performNative:(NSDictionary *)operation reply:(CapReply)reply;
@end

#if CAP_DESKTOP
void CapNotify(NSString *title, NSString *body);
int CapClaimInstance(NSString *identifier);

@interface CapDesktop : NSObject
- (instancetype)initWithApp:(CapApp *)app;
- (void)installWithAppMenu:(NSMenu *)appMenu fileMenu:(NSMenu *)file;
- (void)prepareNotifications;
- (void)start;
- (void)stop;
- (BOOL)openURLs:(NSArray<NSURL *> *)urls fromDrop:(CapWindow *)window;
@end

@interface CapDesktopWindow : NSWindow
@end
@interface CapDesktopView : WKWebView
@property (weak) CapWindow *owner;
@end
#endif

#if CAP_TEST
void CapTestInstall(WKUserContentController *controller, CapWindow *window);
void CapTestReady(CapWindow *window);
void CapTestFailure(NSString *reason);
#endif
