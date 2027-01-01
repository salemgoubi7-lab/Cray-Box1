import { GradientSkyShader } from '../../lib/shaders/GradientSkyShader';
import * as THREE from 'three';
import { World } from './World';
import { IUpdatable } from '../interfaces/IUpdatable';
import { default as CSM } from 'three-csm';
import { isMobileDevice } from '../core/MemoryManager';
import { WorldConfig } from '../config/WorldConfig';

/** Half-size of the single sun shadow box that follows the player (56 x 56 m). */
export const SUN_SHADOW_HALF = WorldConfig.SUN_SHADOW_HALF;
const SUN_SHADOW_DISTANCE = WorldConfig.SUN_SHADOW_DISTANCE;

export class Sky extends THREE.Object3D implements IUpdatable
{
	public updateOrder: number = 5;

	public sunPosition: THREE.Vector3 = new THREE.Vector3();
	public csm: any;

	set theta(value: number) {
		this._theta = value;
		this.refreshSunPosition();
	}

	set phi(value: number) {
		this._phi = value;
		this.refreshSunPosition();
		this.refreshHemiIntensity();
	}

	private _phi: number = 14;
	private _theta: number = 142;

	private hemiLight: THREE.HemisphereLight;
	private ambientLight: THREE.AmbientLight;
	private maxHemiIntensity: number = 0.68;
	private minHemiIntensity: number = 0.52;

	private skyMesh: THREE.Mesh;
	private skyMaterial: THREE.ShaderMaterial;

	private world: World;

	constructor(world: World)
	{
		super();

		this.world = world;

		// Sky material: Golden Hour indigo zenith -> dusk mauve mid -> warm amber horizon
		this.skyMaterial = new THREE.ShaderMaterial({
			uniforms: THREE.UniformsUtils.clone(GradientSkyShader.uniforms),
			fragmentShader: GradientSkyShader.fragmentShader,
			vertexShader: GradientSkyShader.vertexShader,
			side: THREE.BackSide,
			depthWrite: false,
			fog: false
		});
		// Ensure shader uniforms are linearised to match sRGB output pipeline
		this.skyMaterial.uniforms.topColor.value.setHex(WorldConfig.SKY_TOP_COLOR).convertSRGBToLinear();
		this.skyMaterial.uniforms.midColor.value.setHex(WorldConfig.SKY_MID_COLOR).convertSRGBToLinear();
		this.skyMaterial.uniforms.horizonColor.value.setHex(WorldConfig.SKY_HORIZON_COLOR).convertSRGBToLinear();
		this.skyMaterial.uniforms.sunColor.value.setHex(WorldConfig.SUN_COLOR).convertSRGBToLinear();

		// Lightweight sky dome (exact 16x12 segments, inside camera.far)
		this.skyMesh = new THREE.Mesh(
			new THREE.SphereBufferGeometry(
				WorldConfig.SKY_DOME_RADIUS,
				WorldConfig.SKY_SEGMENTS_W,
				WorldConfig.SKY_SEGMENTS_H
			),
			this.skyMaterial
		);
		this.attach(this.skyMesh);

		// Ambient bounce: cool blue/purple dusk sky fill over warm golden-brown ground
		this.hemiLight = new THREE.HemisphereLight( 0x6f82bd, 0x6e4e3a, 0.68 );
		this.refreshHemiIntensity();
		this.hemiLight.color.setHex( 0x6f82bd ).convertSRGBToLinear();
		this.hemiLight.groundColor.setHex( 0x6e4e3a ).convertSRGBToLinear();
		this.hemiLight.position.set( 0, 60, 0 );
		this.world.graphicsWorld.add( this.hemiLight );

		// Subtle warm fill keeps shadow sides & vehicle interiors readable without flattening contrast
		this.ambientLight = new THREE.AmbientLight( 0xffd2ad, 0.28 );
		this.ambientLight.color.convertSRGBToLinear();
		this.world.graphicsWorld.add( this.ambientLight );

		// Single-cascade CSM sun shadow box following the player (mobile-friendly 56 x 56 m)
		const splitsCallback = (amount: number) =>
		{
			const arr: number[] = [];
			for (let i = amount - 1; i >= 0; i--)
			{
				arr.push(Math.pow(1 / 4, i));
			}
			return arr;
		};

		const isMobile = isMobileDevice();

		this.csm = new CSM({
			fov: 80,
			far: SUN_SHADOW_HALF * 2,
			lightIntensity: 1.35,
			cascades: 1,
			shadowMapSize: isMobile ? WorldConfig.SUN_SHADOW_MAP_MOBILE : WorldConfig.SUN_SHADOW_MAP_DESKTOP,
			camera: world.camera,
			parent: world.graphicsWorld,
			mode: 'custom',
			customSplitsCallback: splitsCallback
		});
		this.csm.fade = true;

		// Golden Hour low-angle warm orange/gold sun with tight PCF soft shadow frustum around the player
		for (const light of this.csm.lights)
		{
			light.color.setHex(0xffa64d).convertSRGBToLinear();
			light.shadow.bias = -0.0004;
			light.shadow.normalBias = 0.03;
			light.shadow.radius = 2.5;
			light.shadow.camera.left = -SUN_SHADOW_HALF;
			light.shadow.camera.right = SUN_SHADOW_HALF;
			light.shadow.camera.top = SUN_SHADOW_HALF;
			light.shadow.camera.bottom = -SUN_SHADOW_HALF;
			light.shadow.camera.near = 1;
			light.shadow.camera.far = SUN_SHADOW_DISTANCE * 2;
			light.shadow.camera.updateProjectionMatrix();
		}

		this.refreshSunPosition();

		world.graphicsWorld.add(this);
		world.registerUpdatable(this);
	}

	public update(_timeScale: number): void
	{
		this.position.copy(this.world.camera.position);
		this.refreshSunPosition();

		this.csm.update(this.world.camera.matrix);
		if (!this.csm.lightDirection)
		{
			this.csm.lightDirection = new THREE.Vector3();
		}
		this.csm.lightDirection.set(-this.sunPosition.x, -this.sunPosition.y, -this.sunPosition.z).normalize();

		this.focusSunShadow();
	}

	/**
	 * Re-centres the single cascade on the player and pins its ortho box to SUN_SHADOW_HALF,
	 * so the 56 m map delivers crisp contact shadows around facades and vehicles.
	 */
	private focusSunShadow(): void
	{
		const player = this.world.characters && this.world.characters[0];
		const focus = player ? player.position : this.world.camera.position;
		const dir = this.csm.lightDirection;

		for (const light of this.csm.lights)
		{
			light.position.set(
				focus.x - dir.x * SUN_SHADOW_DISTANCE,
				focus.y - dir.y * SUN_SHADOW_DISTANCE,
				focus.z - dir.z * SUN_SHADOW_DISTANCE
			);
			light.target.position.copy(focus);
			light.target.updateMatrixWorld();

			const camera = light.shadow.camera;
			if (camera.right !== SUN_SHADOW_HALF || camera.far !== SUN_SHADOW_DISTANCE * 2)
			{
				camera.left = -SUN_SHADOW_HALF;
				camera.right = SUN_SHADOW_HALF;
				camera.top = SUN_SHADOW_HALF;
				camera.bottom = -SUN_SHADOW_HALF;
				camera.near = 1;
				camera.far = SUN_SHADOW_DISTANCE * 2;
				camera.updateProjectionMatrix();
			}
			camera.updateMatrixWorld();
			light.updateMatrixWorld();
		}
	}

	public refreshSunPosition(): void
	{
		const sunDistance = 10;

		this.sunPosition.x = sunDistance * Math.sin(this._theta * Math.PI / 180) * Math.cos(this._phi * Math.PI / 180);
		this.sunPosition.y = sunDistance * Math.sin(this._phi * Math.PI / 180);
		this.sunPosition.z = sunDistance * Math.cos(this._theta * Math.PI / 180) * Math.cos(this._phi * Math.PI / 180);

		this.skyMaterial.uniforms.sunPosition.value.copy(this.sunPosition);
		this.skyMaterial.uniforms.cameraPos.value.copy(this.world.camera.position);
	}

	public refreshHemiIntensity(): void
	{
		this.hemiLight.intensity = this.minHemiIntensity + Math.pow(1 - (Math.abs(this._phi - 90) / 90), 0.25) * (this.maxHemiIntensity - this.minHemiIntensity);
	}

	public dispose(): void
	{
		if (this.skyMesh)
		{
			this.skyMesh.geometry?.dispose();
			this.skyMesh.parent?.remove(this.skyMesh);
		}
		this.skyMaterial?.dispose();
		if (this.hemiLight)
		{
			this.hemiLight.parent?.remove(this.hemiLight);
		}
		if (this.ambientLight)
		{
			this.ambientLight.parent?.remove(this.ambientLight);
		}
		if (this.csm)
		{
			if (Array.isArray(this.csm.lights))
			{
				for (const light of this.csm.lights)
				{
					if (light.shadow?.map)
					{
						light.shadow.map.dispose();
						light.shadow.map = null;
					}
					light.target?.parent?.remove(light.target);
					light.parent?.remove(light);
				}
			}
			if (typeof this.csm.remove === 'function')
			{
				try { this.csm.remove(); } catch { /* safe cleanup */ }
			}
			if (typeof this.csm.dispose === 'function')
			{
				try { this.csm.dispose(); } catch { /* safe cleanup */ }
			}
		}
		this.parent?.remove(this);
	}
}