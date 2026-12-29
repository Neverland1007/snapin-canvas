#pragma once

#include <stdint.h>
#include <string.h>
#ifdef __aarch64__
#include <arm_neon.h>
#endif

// Internal buffers only. Compress 8 RGBA16 lanes if the high precision
// words fit in 3x8-bit offsets and a common alpha. No float conversion.
static inline size_t packRow(void *out, const void *in, size_t size) {
    const uint8_t *src = in;
    uint8_t *dst = out;
#ifdef __aarch64__
    while (size >= 64) {
        uint16x8x4_t rgba = vld4q_u16((const uint16_t *)src);
        uint16_t r=vminvq_u16(rgba.val[0]), g=vminvq_u16(rgba.val[1]);
        uint16_t b=vminvq_u16(rgba.val[2]), a=vminvq_u16(rgba.val[3]);
        uint16x8_t dr=vsubq_u16(rgba.val[0],vdupq_n_u16(r));
        uint16x8_t dg=vsubq_u16(rgba.val[1],vdupq_n_u16(g));
        uint16x8_t db=vsubq_u16(rgba.val[2],vdupq_n_u16(b));
        uint16x8_t maxDelta=vorrq_u16(dr,vorrq_u16(dg,db));
        if (vmaxvq_u16(maxDelta) <= 255 && a == vmaxvq_u16(rgba.val[3])) {
            *dst++=1;
            const uint16_t base[4]={r,g,b,a};
            memcpy(dst,base,8);
            uint8x8x3_t delta = {{vmovn_u16(dr),vmovn_u16(dg),vmovn_u16(db)}};
            vst3_u8(dst+8,delta);
            dst+=32;
        } else {
            *dst++=0;
            memcpy(dst,src,64);
            dst+=64;
        }
        src+=64; size-=64;
    }
#endif
    memcpy(dst,src,size);
    return (size_t)(dst-(uint8_t *)out)+size;
}

static inline size_t unpackRow(void *out, const void *in, size_t size) {
    uint8_t *dst = out;
    const uint8_t *src = in;
#ifdef __aarch64__
    while (size>=64) {
        if (*src++) {
            uint16_t base[4];
            memcpy(base,src,8);
            uint8x8x3_t delta = vld3_u8(src+8);
            uint16x8x4_t rgba;
            rgba.val[0]=vaddw_u8(vdupq_n_u16(base[0]),delta.val[0]);
            rgba.val[1]=vaddw_u8(vdupq_n_u16(base[1]),delta.val[1]);
            rgba.val[2]=vaddw_u8(vdupq_n_u16(base[2]),delta.val[2]);
            rgba.val[3]=vdupq_n_u16(base[3]);
            vst4q_u16((uint16_t *)dst,rgba);
            src+=32;
        } else {
            memcpy(dst,src,64);
            src+=64;
        }
        dst+=64; size-=64;
    }
#endif
    memcpy(dst,src,size);
    return (size_t)(src-(const uint8_t *)in)+size;
}
