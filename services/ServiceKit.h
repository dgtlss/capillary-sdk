// A single request per process. The host supplies no arguments, paths or environment overrides.
#import <Foundation/Foundation.h>

enum { MiB = 1024 * 1024, chunkLimit = 256 * 1024, mediaLimit = 16 * MiB,
       storeLimit = 512 * MiB, entryLimit = 512 };

BOOL validName(id name);
BOOL integer(id value, NSInteger min, NSInteger max);
NSData *loadFile(int root, NSString *name, NSUInteger limit);
NSDictionary *saveFile(int root, NSString *name, NSData *data);
NSDictionary *failure(NSString *reason);
NSDictionary *media(int root, NSDictionary *request);
NSDictionary *zipFiles(int root, NSDictionary *request);
NSDictionary *extractFile(int root, NSDictionary *request);
