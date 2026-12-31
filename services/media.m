#import "ServiceKit.h"
#import <CoreGraphics/CoreGraphics.h>
#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>
#if CLASSIFY
#import <Vision/Vision.h>
#endif

static NSData *makePDF(NSString *text) {
    if (![text isKindOfClass:NSString.class] || !text.length || text.length > 4096) return nil;
    CGRect page = CGRectMake(0, 0, 612, 792);
    NSMutableData *data = [NSMutableData data];
    CGDataConsumerRef consumer = CGDataConsumerCreateWithCFData((__bridge CFMutableDataRef)data);
    CGContextRef pdf = CGPDFContextCreate(consumer, &page, NULL);
    CGDataConsumerRelease(consumer);
    if (!pdf) return nil;
    CTFontRef font = CTFontCreateWithName(CFSTR("Helvetica"), 16, NULL);
    NSAttributedString *body = [[NSAttributedString alloc] initWithString:text
        attributes:@{(__bridge NSString *)kCTFontAttributeName: (__bridge id)font}];
    CFRelease(font);
    CTFramesetterRef layout = CTFramesetterCreateWithAttributedString((__bridge CFAttributedStringRef)body);
    CGPathRef box = CGPathCreateWithRect(CGRectInset(page, 48, 48), NULL);
    CFIndex start = 0;
    for (int pageNumber = 0; start < body.length && pageNumber < 16; pageNumber++) {
        CTFrameRef frame = CTFramesetterCreateFrame(layout, CFRangeMake(start, 0), box, NULL);
        CGPDFContextBeginPage(pdf, NULL);
        CTFrameDraw(frame, pdf);
        CGPDFContextEndPage(pdf);
        CFIndex count = CTFrameGetVisibleStringRange(frame).length;
        CFRelease(frame);
        if (!count) break;
        start += count;
    }
    CGPathRelease(box);
    CFRelease(layout);
    CGPDFContextClose(pdf);
    CGContextRelease(pdf);
    return start == body.length ? data : nil;
}

static CGImageRef renderPDF(NSData *data, NSInteger page, NSInteger pixels) {
    CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)data);
    CGPDFDocumentRef doc = CGPDFDocumentCreateWithProvider(provider);
    CGDataProviderRelease(provider);
    if (!doc) return NULL;
    CGImageRef result = NULL;
    CGPDFPageRef sheet = CGPDFDocumentIsEncrypted(doc) ? NULL : CGPDFDocumentGetPage(doc, page);
    if (sheet) {
        CGRect box = CGPDFPageGetBoxRect(sheet, kCGPDFMediaBox);
        if (box.size.width >= 1 && box.size.height >= 1 && box.size.width <= 14400 && box.size.height <= 14400) {
            CGFloat scale = pixels / MAX(box.size.width, box.size.height);
            size_t w = MAX(1, round(box.size.width * scale)), h = MAX(1, round(box.size.height * scale));
            if (CGPDFPageGetRotationAngle(sheet) % 180) { size_t swap = w; w = h; h = swap; }
            CGRect target = CGRectMake(0, 0, w, h);
            CGColorSpaceRef color = CGColorSpaceCreateDeviceRGB();
            CGContextRef canvas = CGBitmapContextCreate(NULL, w, h, 8, 0, color, (CGBitmapInfo)kCGImageAlphaNoneSkipLast);
            CGColorSpaceRelease(color);
            if (canvas) {
                CGContextSetRGBFillColor(canvas, 1, 1, 1, 1);
                CGContextFillRect(canvas, target);
                CGContextConcatCTM(canvas, CGPDFPageGetDrawingTransform(sheet, kCGPDFMediaBox, target, 0, true));
                CGContextDrawPDFPage(canvas, sheet);
                result = CGBitmapContextCreateImage(canvas);
                CGContextRelease(canvas);
            }
        }
    }
    CGPDFDocumentRelease(doc);
    return result;
}

static CGImageRef thumbnail(NSData *data, NSInteger pixels) {
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!source) return NULL;
    NSString *type = (__bridge NSString *)CGImageSourceGetType(source);
    CGImageRef result = NULL;
    if (([type isEqual:@"public.png"] || [type isEqual:@"public.jpeg"]) && CGImageSourceGetCount(source) == 1) {
        NSDictionary *info = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
        double width = [info[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
        double height = [info[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
        if (width > 0 && height > 0 && width * height <= 16000000) {
            NSDictionary *options = @{
                (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
                (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
                (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @(pixels)};
            result = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)options);
        }
    }
    CFRelease(source);
    return result;
}

static NSData *encodePNG(CGImageRef image) {
    NSMutableData *data = [NSMutableData data];
    CGImageDestinationRef dest = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data,
                                                                 CFSTR("public.png"), 1, NULL);
    if (!dest) return nil;
    CGImageDestinationAddImage(dest, image, NULL);
    BOOL ok = CGImageDestinationFinalize(dest);
    CFRelease(dest);
    return ok ? data : nil;
}

#if CLASSIFY
// Use Vision's built-in on-device classifier. No URL, model path or download API.
static NSDictionary *classify(CGImageRef image) {
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
    VNClassifyImageRequest *request = [VNClassifyImageRequest new];
    if (![handler performRequests:@[request] error:nil]) return failure(@"unavailable");
    NSMutableArray *labels = [NSMutableArray array];
    for (VNClassificationObservation *item in request.results) {
        [labels addObject:@{@"label": item.identifier, @"confidence": @(item.confidence)}];
        if (labels.count == 5) break;
    }
    return labels.count ? @{@"ok": @YES, @"labels": labels} : failure(@"unavailable");
}
#endif

NSDictionary *media(int root, NSDictionary *req) {
    NSString *op = req[@"op"];
    NSNumber *pixels = req[@"pixels"] ?: @512, *page = req[@"page"] ?: @1;
    if ((![op isEqual:@"classify"] && !validName(req[@"output"])) ||
        !integer(pixels, 16, 1024) || !integer(page, 1, 64)) return failure(@"invalid");
    NSData *data;
    if ([op isEqual:@"pdf.create"]) {
        data = makePDF(req[@"text"]);
    } else {
        NSData *source = loadFile(root, req[@"name"], mediaLimit);
        if (!source.length) return failure(@"file");
        CGImageRef image = [op isEqual:@"pdf.render"] ? renderPDF(source, page.integerValue, pixels.integerValue)
                                                       : thumbnail(source, pixels.integerValue);
        if (!image) return failure(@"format");
#if CLASSIFY
        if ([op isEqual:@"classify"]) {
            NSDictionary *reply = classify(image);
            CGImageRelease(image);
            return reply;
        }
#endif
        data = encodePNG(image);
        CGImageRelease(image);
    }
    return data.length ? saveFile(root, req[@"output"], data) : failure(@"format");
}
