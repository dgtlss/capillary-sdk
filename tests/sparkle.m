// Run an older app against the locally signed feed without installing it.
#import <AppKit/AppKit.h>
#import <Sparkle/Sparkle.h>

@interface Probe : NSObject <SPUUpdaterDelegate>
@end

@implementation Probe
- (void)updater:(SPUUpdater *)updater didFindValidUpdate:(SUAppcastItem *)item {
    NSLog(@"Sparkle found %@", item.versionString);
    exit([item.versionString isEqualToString:@"0.1.1"] ? 0 : 2);
}
- (void)updater:(SPUUpdater *)updater didAbortWithError:(NSError *)error {
    NSLog(@"Sparkle failed: %@", error);
    exit(3);
}
@end

int main(void) {
    @autoreleasepool {
        [NSApplication.sharedApplication setActivationPolicy:NSApplicationActivationPolicyProhibited];
        Probe *probe = [Probe new];
        SPUStandardUpdaterController *controller = [[SPUStandardUpdaterController alloc]
            initWithStartingUpdater:NO updaterDelegate:probe userDriverDelegate:nil];
        NSError *error = nil;
        if (![controller.updater startUpdater:&error]) {
            NSLog(@"Failed to start updater: %@", error);
            return 4;
        }
        [controller.updater checkForUpdateInformation];
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:10]];
        NSLog(@"Timed out waiting for %@", probe);
        return 5;
    }
}
