#include "../../native/dock/PixelPack.h"
#include <stdlib.h>
#include <stdio.h>
#include <assert.h>

int main(void) {
    uint8_t src[4096], dst[4096], blob[4160];
    for (size_t n=1; n<=sizeof(src); n++) {
        for (size_t i=0; i<n; i++) src[i]=rand()&255;
        for (size_t row=0; row+64<=n; row+=64) {
            if (row%192==64) continue;
            for (size_t i=row; i<row+64; i+=8) {
                src[i+1]=0x12; src[i+3]=0x33; src[i+5]=0x85;
                src[i+6]=0x56; src[i+7]=0x89;
            }
        }
        size_t bytes=packRow(blob,src,n);
        assert(bytes<=n+n/64);
        size_t consumed=unpackRow(dst,blob,n);
        assert(bytes==consumed && memcmp(src,dst,n)==0);
    }
    puts("PASS: 4096 lengths with mixed compressible and raw blocks");
}
