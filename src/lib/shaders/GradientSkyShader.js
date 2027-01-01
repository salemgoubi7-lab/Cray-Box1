/**
 * Lightweight sunlit vertical-gradient sky dome for Southeast BOX.
 *
 * Clear Los Santos blue zenith -> warm-neutral airy horizon haze + crisp sun disc
 * and soft atmospheric halo. Matches fog colour at the horizon so distant Vinewood
 * Hills and ocean dissolve naturally into the sky in a single draw call.
 */

const THREE = require('three');

export let GradientSkyShader = {
  uniforms: {
    topColor: { value: new THREE.Color(0x5d9ee0) },
    midColor: { value: new THREE.Color(0x9bc7ea) },
    horizonColor: { value: new THREE.Color(0xdce8f0) },
    sunColor: { value: new THREE.Color(0xfff4e0) },
    sunPosition: { value: new THREE.Vector3() },
    cameraPos: { value: new THREE.Vector3() }
  },

  vertexShader: `
    varying vec3 vWorldPosition;

    void main() {
      vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
      vWorldPosition = worldPosition.xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,

  fragmentShader: `
    uniform vec3 topColor;
    uniform vec3 midColor;
    uniform vec3 horizonColor;
    uniform vec3 sunColor;
    uniform vec3 sunPosition;
    uniform vec3 cameraPos;

    varying vec3 vWorldPosition;

    void main() {
      vec3 dir = normalize( vWorldPosition - cameraPos );
      float height = clamp( dir.y, 0.0, 1.0 );

      // Three-stop Golden Hour sunset gradient: warm amber horizon -> mauve dusk -> deep indigo zenith
      vec3 lower = mix( horizonColor, midColor, smoothstep( 0.0, 0.28, height ) );
      vec3 color = mix( lower, topColor, pow( height, 0.65 ) );

      // Warm golden-orange atmospheric Mie scatter toward the low sun
      vec3 sunDir = normalize( sunPosition );
      float cosSun = max( dot( dir, sunDir ), 0.0 );
      float horizonMask = 1.0 - smoothstep( 0.0, 0.52, height );
      vec3 warmScatter = mix( sunColor, horizonColor, 0.35 );
      color += warmScatter * pow( cosSun, 3.0 ) * ( 0.16 + 0.32 * horizonMask );
      // Soft golden halo + bright HDR solar disc (triggers subtle selective Bloom)
      color += sunColor * pow( cosSun, 28.0 ) * 0.42;
      color += sunColor * pow( cosSun, 380.0 ) * 1.95;

      // Subtle rose-amber horizon band just above the ocean line
      float band = exp( -abs( height - 0.02 ) * 14.0 );
      color += vec3( 0.22, 0.09, 0.02 ) * band * ( 0.45 + 0.55 * pow( cosSun, 2.0 ) );

      // Blend just below horizon slightly darker/hazier for ocean edge continuity
      float below = clamp( -dir.y, 0.0, 1.0 );
      color = mix( color, horizonColor * 0.88, smoothstep( 0.0, 0.20, below ) );

      gl_FragColor = vec4( color, 1.0 );
    }
  `
};
