#import "ServiceKit.h"
#import <sys/stat.h>

// macOS ships libarchive and its man pages but omits archive.h from the SDK.
// Declare only the public in-memory ZIP API. Never use the disk extraction API.
struct archive;
struct archive_entry;
extern struct archive *archive_write_new(void);
extern int archive_write_set_format_zip(struct archive *);
extern int archive_write_open_memory(struct archive *, void *, size_t, size_t *);
extern int archive_write_header(struct archive *, struct archive_entry *);
extern ssize_t archive_write_data(struct archive *, const void *, size_t);
extern int archive_write_close(struct archive *);
extern int archive_write_free(struct archive *);
extern struct archive_entry *archive_entry_new(void);
extern void archive_entry_free(struct archive_entry *);
extern void archive_entry_set_pathname(struct archive_entry *, const char *);
extern void archive_entry_set_size(struct archive_entry *, int64_t);
extern void archive_entry_set_mode(struct archive_entry *, mode_t);
extern struct archive *archive_read_new(void);
extern int archive_read_support_format_zip_seekable(struct archive *);
extern int archive_read_open_memory(struct archive *, const void *, size_t);
extern int archive_read_next_header(struct archive *, struct archive_entry **);
extern ssize_t archive_read_data(struct archive *, void *, size_t);
extern int archive_read_free(struct archive *);
extern const char *archive_entry_pathname(struct archive_entry *);
extern const char *archive_entry_hardlink(struct archive_entry *);
extern mode_t archive_entry_filetype(struct archive_entry *);
extern int64_t archive_entry_size(struct archive_entry *);
extern int archive_entry_is_encrypted(struct archive_entry *);

enum { maxMembers = 64, archiveLimit = mediaLimit + MiB, archiveEOF = 1 };

NSDictionary *zipFiles(int root, NSDictionary *req) {
    NSArray *names = req[@"names"];
    if (![names isKindOfClass:NSArray.class] || !names.count || names.count > maxMembers ||
        !validName(req[@"output"])) return failure(@"invalid");
    NSMutableSet *seen = [NSMutableSet set];
    NSMutableData *buffer = [NSMutableData dataWithLength:archiveLimit];
    size_t used = 0, remaining = mediaLimit;
    struct archive *writer = archive_write_new();
    if (!writer) return failure(@"zip");
    BOOL ok = !archive_write_set_format_zip(writer) &&
              !archive_write_open_memory(writer, buffer.mutableBytes, buffer.length, &used);
    for (NSString *name in names) {
        if (!ok || !validName(name) || [seen containsObject:name.lowercaseString]) { ok = NO; break; }
        [seen addObject:name.lowercaseString];
        NSData *data = loadFile(root, name, remaining);
        if (!data) { ok = NO; break; }
        remaining -= data.length;
        struct archive_entry *entry = archive_entry_new();
        if (!entry) { ok = NO; break; }
        archive_entry_set_pathname(entry, name.UTF8String);
        archive_entry_set_mode(entry, S_IFREG | 0600);
        archive_entry_set_size(entry, data.length);
        ok = !archive_write_header(writer, entry) &&
             archive_write_data(writer, data.bytes, data.length) == (ssize_t)data.length;
        archive_entry_free(entry);
    }
    if (archive_write_close(writer)) ok = NO;
    archive_write_free(writer);
    if (!ok || !used) return failure(@"zip");
    buffer.length = used;
    return saveFile(root, req[@"output"], buffer);
}

NSDictionary *extractFile(int root, NSDictionary *req) {
    if (!validName(req[@"member"]) || !validName(req[@"output"])) return failure(@"invalid");
    NSData *input = loadFile(root, req[@"name"], archiveLimit);
    if (!input) return failure(@"file");
    struct archive *reader = archive_read_new();
    if (!reader) return failure(@"zip");
    NSMutableSet *seen = [NSMutableSet set];
    NSMutableData *selected = nil;
    NSInteger remaining = mediaLimit;
    int status = archive_read_support_format_zip_seekable(reader);
    if (!status) status = archive_read_open_memory(reader, input.bytes, input.length);
    // Validate all entries before publishing even one. Count actual expanded bytes,
    // reject size mismatches and let libarchive verify the stream and CRC.
    while (!status) {
        struct archive_entry *entry = NULL;
        status = archive_read_next_header(reader, &entry);
        if (status) break;
        const char *path = archive_entry_pathname(entry);
        NSString *name = path ? [NSString stringWithUTF8String:path] : nil;
        int64_t size = archive_entry_size(entry);
        if (!validName(name) || seen.count == maxMembers || [seen containsObject:name.lowercaseString] ||
            archive_entry_filetype(entry) != S_IFREG || archive_entry_hardlink(entry) ||
            archive_entry_is_encrypted(entry) || size < 0 || size > remaining) {
            status = -1;
            break;
        }
        [seen addObject:name.lowercaseString];
        BOOL pick = [name isEqual:req[@"member"]];
        if (pick) selected = [NSMutableData dataWithCapacity:size];
        char bytes[32768];
        ssize_t n;
        while ((n = archive_read_data(reader, bytes, sizeof bytes)) > 0) {
            if (n > size) { status = -1; break; }
            size -= n;
            remaining -= n;
            if (pick) [selected appendBytes:bytes length:n];
        }
        if (n < 0 || size != 0) status = -1;
    }
    archive_read_free(reader);
    if (status != archiveEOF || !selected) return failure(@"zip");
    return saveFile(root, req[@"output"], selected);
}
