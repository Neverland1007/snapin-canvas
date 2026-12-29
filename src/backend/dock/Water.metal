#include <metal_stdlib>
using namespace metal;

// The icon art is sRGB-encoded, with full-bleed colour outside the macOS mask.
// Positions and displacements below are fractions of the visible tile, Y down.
constexpr sampler linearImage(coord::normalized, address::clamp_to_edge, filter::linear);

float outline(float2 uv) {
    float2 p = abs(uv - 0.5f);
    float2 q = max(p - .180f, 0.f) / .320f;
    return (pow(pow(q.x, 2.57f) + pow(q.y, 2.57f), 1.f/2.57f)-1.f)*.32f;
}

float3 water(texture2d<float, access::sample> art, float2 uv, float4 state, float aa) {
    float3 dry = art.sample(linearImage, uv).rgb;
    float fill = state.x;
    if (fill <= 0.f) return dry;

    float t = state.y;
    float x = uv.x - .5f;
    float swing = sin(2.f*t+.24f);
    float returning = sin(3.f*t-1.5f);
    float activity = smoothstep(0.f, .135f, min(fill,1.f-fill));
    float tilt = (.142f*swing + .043f*returning + state.z)*activity;
    float phase = 5.9f*x - 2.f*t + .43f*sin(t);
    float swell = 9.7f*x + 3.f*t;
    // A long rocking wave and its return from the far wall. The meniscus
    // flattens as the vessel becomes empty/full and curls up at contact.
    float edge = exp(-max(.5f - abs(x),0.f)*51.f);
    float h = 1.f - fill + tilt*x + activity*(.017f*sin(phase) + .004f*cos(swell) - .008f*edge);
    float slope = tilt + activity*(.1003f*cos(phase)-.0388f*sin(swell));
    float width = activity*(.022f + .012f*sin(3.9f*x+2.f*t) + .006f*cos(phase));
    float front = h + .5f*width, back = h - .5f*width;
    float d = uv.y-front;
    if (uv.y < back - 2.f*aa) return dry;

    // Inverse lens. Across the interface the ray jumps, then bends back
    // gradually with depth. Both the mark and the enamel below it refract.
    float z = max(d, 0.f);
    float shallow = exp(-z*7.8f);
    float lift = sin(2.f*t + 5.4f*z - .7f);
    float bend = sin(6.4f*x - 3.f*t + 4.3f*z);
    float lens = 1.f - .155f*smoothstep(0.f,.26f,fill);
    float2 ray = float2(.5f) + (uv-.5f)*float2(lens, .90f);
    ray.x += (.135f*slope + .019f*lift)*shallow
           + (.026f*lift+.014f*bend)*(.52f + .48f*cos(3.f*z))
           + .021f*sin(2.f*t-1.4f)*sin(7.5f*z);
    ray.y += .024f*cos(phase+5.5f*z)*exp(-z*2.3f)
           + .012f*bend - .026f*shallow + .025f*x*lift;
    ray.x += x*.028f*cos(8.f*z + 3.f*t);
    float3 seen = art.sample(linearImage, ray).rgb;
    // Map the dark enamel and the bright mark separately at each depth.
    // Keep the logo luminous in deep water without lifting the black point.
    float depth = smoothstep(0.f,.82f,z + .14f*uv.y);
    float3 blue = mix(float3(.012f,.323f,.682f),float3(.004f,.049f,.221f),depth);
    float3 ice = mix(float3(.883f,.973f,1.f),float3(.714f,.861f,1.f),depth);
    float3 wet = mix(blue,ice,seen);
    float cobalt = smoothstep(.60f,1.f,uv.y);
    wet += float3(.018f,.046f,.11f)*cobalt;
    wet += float3(.082f,.151f,.21f)*exp((uv.y-1.f)*32.f);
    wet += float3(.008f,.085f,.146f) * (1.f-cobalt) * (.5f+.5f*bend)*exp(-z*3.4f);
    float caustic = z-.042f-.016f*cos(phase+.6f);
    wet += float3(.028f,.045f,.059f)*exp(-abs(caustic)*40.f)*(.55f+.45f*cos(swell));
    float underside = exp(-z*64.f);
    wet *= 1.f - .11f*underside*activity;

    // A narrow reflected strip between back and front, then a travelling
    // silver glint along the near rim. These are separate from the submerged art.
    float v = saturate((uv.y - back) / max(width, .001f));
    float3 reflected = art.sample(linearImage, float2(uv.x + .033f*slope, back - v*width*1.55f)).rgb;
    float3 surface = mix(reflected, wet, .45f) + float3(.085f,.135f,.166f);
    surface += .055f*(1.f-v) + .030f*sin(phase);
    float3 rgb = mix(dry, surface, smoothstep(-aa,aa,uv.y-back));
    rgb = mix(rgb, wet, smoothstep(-aa,aa,d));
    float glint = .65f + .28f*cos(phase+.85f) + .07f*cos(swell);
    float nearLine = 1.f-smoothstep(.0029f-aa,.0029f+aa,abs(d));
    float farLine = 1.f-smoothstep(.0015f-aa,.0015f+aa,abs(uv.y-back));
    rgb = mix(rgb,float3(.69f,.84f,.95f),farLine*.31f*activity);
    rgb = mix(rgb,float3(.83f,.957f,1.f),nearLine*(.49f+.48f*glint)*activity);
    return saturate(rgb + float3(.025f,.052f,.068f)*exp(-abs(d)*94.f)*activity);
}

kernel void liquid(texture2d<float, access::sample> art [[texture(0)]],
                   texture2d<float, access::write> out [[texture(1)]],
                   constant float4 &state [[buffer(0)]], uint2 pixel [[thread_position_in_grid]]) {
    float px = 1.f / float(out.get_width());
    float2 uv = (float2(pixel)+.5f)*px;
    float dist = outline(uv);
    float a = 1.f-smoothstep(-.58f*px,.58f*px,dist);
    if (a==0.f) { out.write(float4(0),pixel); return; }
    float3 color = float3(0.f);
    // Four sub-pixel rays keep the clipped white strokes stable at Dock size.
    for (int i=0; i<4; ++i) {
        float2 delta = (float2(i&1,i>>1) - .5f) * (.5f*px);
        color += .25f*water(art,uv + delta,state,px*.38f);
    }
    float rim = 1.f-smoothstep(.006f-.6f*px,.006f+.6f*px,-dist);
    float light = .30f+.26f*pow(abs(uv.y-.51f)*1.96f,2.f)+.09f*cos(uv.x*6.f);
    color = mix(color,float3(.87f,.926f,1.f),saturate(rim*light));
    color += float3(.14f,.32f,.53f)*state.w*exp(dist*25.f);
    out.write(float4(saturate(color)*a,a),pixel);
}
