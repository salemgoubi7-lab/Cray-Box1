/**
 * Ultra-lightweight GPU-only ocean shader (Three.js 0.113.0 / WebGL1 compatible).
 * Driven solely by uTime, uSunDirection, cameraPosition, and a static baked
 * coastline depth texture — zero Mirror RenderTarget, zero Reflector, zero
 * CubeCamera, zero per-frame CanvasTexture uploads.
 */

export const OceanVertexShader = /* glsl */ `
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const OceanFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform vec3 uShallowColor;
  uniform vec3 uMidColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSkyHorizonColor;
  uniform vec3 uSkyZenithColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uWorldSize;
  uniform float uWorldHalf;
  uniform sampler2D uDepthMap;

  varying vec3 vWorldPos;

  // Lightweight analytical wave normal perturbation (100% GPU, zero texture lookups)
  vec3 computeWaveNormal(vec2 p, float t) {
    float dx = 0.0;
    float dz = 0.0;

    float w1 = dot(p, vec2(0.024, 0.015)) + t * 0.85;
    float w2 = dot(p, vec2(-0.019, 0.031)) + t * 0.72;
    float w3 = dot(p, vec2(0.048, -0.033)) + t * 1.25;
    float w4 = dot(p, vec2(-0.064, -0.041)) + t * 1.55;

    dx += cos(w1) * 0.024 * 0.36 + cos(w2) * -0.019 * 0.32 + cos(w3) * 0.048 * 0.14 + cos(w4) * -0.064 * 0.08;
    dz += cos(w1) * 0.015 * 0.36 + cos(w2) * 0.031 * 0.32 + cos(w3) * -0.033 * 0.14 + cos(w4) * -0.041 * 0.08;

    return normalize(vec3(-dx * 4.4, 1.0, -dz * 4.4));
  }

  void main() {
    // Map world XZ directly onto the static 512x512 depth texture (no flipY ambiguity)
    vec2 mapUv = (vWorldPos.xz + uWorldHalf) / uWorldSize;
    vec2 clampedUv = clamp(mapUv, 0.0, 1.0);
    float inBounds = step(0.0, mapUv.x) * step(mapUv.x, 1.0) * step(0.0, mapUv.y) * step(mapUv.y, 1.0);
    vec3 depthData = texture2D(uDepthMap, clampedUv).rgb;

    // Outside the 8000x8000 island map, treat as deep open sea
    float depthNorm = mix(1.0, depthData.r, inBounds);
    float shoreBand = depthData.g * inBounds;
    float dryLand = depthData.b * inBounds;

    // View vector & distance
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.0001);

    // Distance-attenuated wave normals prevent horizon & aerial moire aliasing
    float waveFade = 1.0 - smoothstep(180.0, 1400.0, dist);
    vec3 waveN = computeWaveNormal(vWorldPos.xz, uTime);
    vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), waveN, waveFade));

    // Realistic ocean depth gradient: bright crystal turquoise -> coastal cerulean -> deep royal blue
    float tMid = smoothstep(0.0, 0.34, depthNorm);
    float tDeep = smoothstep(0.26, 0.92, depthNorm);
    vec3 waterColor = mix(uShallowColor, uMidColor, tMid);
    waterColor = mix(waterColor, uDeepColor, tDeep);

    // Subtle animated caustic shimmer in shallow turquoise water
    float shallowMask = 1.0 - smoothstep(0.0, 0.42, depthNorm);
    float shimmer = sin(vWorldPos.x * 0.045 + uTime * 1.0) * cos(vWorldPos.z * 0.042 - uTime * 0.85);
    waterColor += vec3(0.05, 0.10, 0.09) * shimmer * shallowMask * waveFade;

    // Fresnel sky tint reflection (zero FBO / zero CubeCamera)
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    fresnel = clamp(fresnel, 0.05, 0.68);
    vec3 skyReflect = mix(uSkyHorizonColor, uSkyZenithColor, clamp(V.y * 1.5, 0.0, 1.0));
    vec3 col = mix(waterColor, skyReflect, fresnel * 0.56);

    // Soft glittering sunlight specular highlight synced with DirectionalLight
    vec3 L = normalize(uSunDirection);
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float specBroad = pow(ndh, 32.0) * 0.14;
    float specSharp = pow(ndh, 180.0) * 0.65 * (0.35 + 0.65 * waveFade);
    col += uSunColor * (specBroad + specSharp) * max(L.y * 1.35, 0.0);

    // Gentle animated shoreline foam hugging the golden sand beach & northern canal
    float wavePulse = 0.5 + 0.5 * sin(depthNorm * 44.0 - uTime * 1.9 + vWorldPos.x * 0.008 + vWorldPos.z * 0.007);
    float foam = shoreBand * (0.24 + 0.42 * wavePulse) * (1.0 - smoothstep(0.30, 0.85, dryLand));
    col = mix(col, uFoamColor, clamp(foam, 0.0, 0.62));

    // Smooth transparency right against the sandy shoreline so submerged sand gleams through
    float alpha = mix(0.62, 0.98, smoothstep(0.0, 0.20, depthNorm));
    alpha *= (1.0 - smoothstep(0.45, 0.92, dryLand));

    // Match exponential horizon fog seamlessly to the daytime sky dome
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, alpha);
  }
`;
