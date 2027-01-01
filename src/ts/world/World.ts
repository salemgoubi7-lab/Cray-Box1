import * as THREE from 'three';
import * as CANNON from 'cannon';
import Swal from 'sweetalert2';
import $ from 'jquery';

import { CameraOperator } from '../core/CameraOperator';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass';
import { FXAAShader  } from 'three/examples/jsm/shaders/FXAAShader';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass';

// Three.js 0.113.0 does not apply renderer toneMapping/outputEncoding to offscreen EffectComposer targets.
// This single lightweight final pass applies ACESFilmicToneMapping + exposure + sRGB encoding accurately.
const ACESOutputShader = {
	uniforms: {
		tDiffuse: { value: null },
		exposure: { value: 1.1 },
	},
	vertexShader: `
		varying vec2 vUv;
		void main() {
			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
		}
	`,
	fragmentShader: `
		uniform sampler2D tDiffuse;
		uniform float exposure;
		varying vec2 vUv;

		vec3 acesFilm(vec3 x) {
			float a = 2.51;
			float b = 0.03;
			float c = 2.43;
			float d = 0.59;
			float e = 0.14;
			return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
		}

		void main() {
			vec4 texel = texture2D(tDiffuse, vUv);
			vec3 color = acesFilm(max(texel.rgb * exposure, vec3(0.0)));
			// Exact linear-to-sRGB approximation (fast on mobile GPUs)
			color = pow(color, vec3(1.0 / 2.2));
			gl_FragColor = vec4(color, texel.a);
		}
	`,
};

import { Detector } from '../../lib/utils/Detector';
import { Stats } from '../../lib/utils/Stats';
import * as GUI from '../../lib/utils/dat.gui';
import { CannonDebugRenderer } from '../../lib/cannon/CannonDebugRenderer';
import * as _ from 'lodash';

import { InputManager } from '../core/InputManager';
import * as Utils from '../core/FunctionLibrary';
import { LoadingManager } from '../core/LoadingManager';
import { InfoStack } from '../core/InfoStack';
import { UIManager } from '../core/UIManager';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { IUpdatable } from '../interfaces/IUpdatable';
import { Character } from '../characters/Character';
import { Path } from './Path';
import { CollisionGroups } from '../enums/CollisionGroups';
import { BoxCollider } from '../physics/colliders/BoxCollider';
import { TrimeshCollider } from '../physics/colliders/TrimeshCollider';
import { Vehicle } from '../vehicles/Vehicle';
import { Scenario } from './Scenario';
import { Sky } from './Sky';
import { ChunkManager } from './ChunkManager';
import { SoutheastBoxMap } from '../maps/southeast_box/SoutheastBoxMap';
import { WorldConfig, isOutsideWorldBounds } from '../config/WorldConfig';

const _worldScratchPos = new THREE.Vector3();
const _worldScratchCannonPos = new CANNON.Vec3();

export class World
{
	public renderer: THREE.WebGLRenderer;
	public camera: THREE.PerspectiveCamera;
	public composer: any;
	public stats: any;
	public graphicsWorld: THREE.Scene;
	public sky: Sky;
	public chunkManager: ChunkManager;
	public physicsWorld: CANNON.World;
	public parallelPairs: any[];
	public physicsFrameRate: number;
	public physicsFrameTime: number;
	public physicsMaxPrediction: number;
	public clock: THREE.Clock;
	public renderDelta: number;
	public logicDelta: number;
	public requestDelta: number;
	public sinceLastFrame: number;
	public justRendered: boolean;
	public params: any;
	public inputManager: InputManager;
	public cameraOperator: CameraOperator;
	public timeScaleTarget: number = 1;
	public console: InfoStack;
	public cannonDebugRenderer: any;
	public scenarios: Scenario[] = [];
	public characters: Character[] = [];
	public vehicles: Vehicle[] = [];
	public paths: Path[] = [];
	public scenarioGUIFolder: any;
	public gui: any;
	public updatables: IUpdatable[] = [];
	public activeMap: string = '';
	public waterLevel: number = WorldConfig.SEA_LEVEL;

	private lastScenarioID: string;
	private fxaaPass: any;
	private bloomPass: any;
	private outputPass: any;
	private southeastBoxMap: SoutheastBoxMap | null = null;
	private rafId: number | null = null;
	private isDisposed: boolean = false;
	private boundOnWindowResize: () => void;

	constructor(worldScenePath?: any)
	{
		const scope = this;

		// WebGL not supported
		if (!Detector.webgl)
		{
			Swal.fire({
				icon: 'warning',
				title: 'WebGL compatibility',
				text: 'This browser doesn\'t seem to have the required WebGL capabilities. The application may not work correctly.',
				footer: '<a href="https://get.webgl.org/" target="_blank">Click here for more information</a>',
				showConfirmButton: false,
				buttonsStyling: false
			});
		}

		// Renderer
		// MSAA + 1x pixel-ratio cap: sharp silhouette edges without heavy fill-rate cost.
		this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
		this.renderer.setSize(window.innerWidth, window.innerHeight);
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = 1.1;
		// Authored palette is sRGB; encode on output so vertex colours land on their hex values.
		this.renderer.outputEncoding = THREE.sRGBEncoding;
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

		this.generateHTML();

		// Auto window resize
		this.boundOnWindowResize = function onWindowResize(): void
		{
			if (scope.isDisposed) return;
			const width = window.innerWidth;
			const height = window.innerHeight;
			const currentPixelRatio = Math.min(scope.renderer.getPixelRatio(), 1);

			scope.camera.aspect = width / height;
			scope.camera.updateProjectionMatrix();
			scope.renderer.setSize(width, height);
			if (scope.composer)
			{
				scope.composer.setSize(width * currentPixelRatio, height * currentPixelRatio);
				if (scope.bloomPass && typeof scope.bloomPass.setSize === 'function')
				{
					scope.bloomPass.setSize(
						Math.max(1, Math.floor(width * currentPixelRatio * 0.5)),
						Math.max(1, Math.floor(height * currentPixelRatio * 0.5))
					);
				}
				if (scope.fxaaPass)
				{
					scope.fxaaPass.uniforms['resolution'].value.set(1 / (width * currentPixelRatio), 1 / (height * currentPixelRatio));
				}
			}
		};
		window.addEventListener('resize', this.boundOnWindowResize, false);

		// Three.js scene
		this.graphicsWorld = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(
			WorldConfig.CAMERA_FOV,
			window.innerWidth / window.innerHeight,
			WorldConfig.CAMERA_NEAR,
			WorldConfig.CAMERA_FAR
		);

		// EffectComposer created lazily for lightweight selective Bloom / optional FXAA
		this.composer = undefined;
		this.fxaaPass = undefined;
		this.bloomPass = undefined;
		this.outputPass = undefined;

		// Physics
		this.physicsWorld = new CANNON.World();
		this.physicsWorld.gravity.set(0, -9.81, 0);
		this.physicsWorld.broadphase = new CANNON.SAPBroadphase(this.physicsWorld);
		this.physicsWorld.solver.iterations = 10;
		this.physicsWorld.allowSleep = true;

		this.parallelPairs = [];
		this.physicsFrameRate = 60;
		this.physicsFrameTime = 1 / this.physicsFrameRate;
		this.physicsMaxPrediction = this.physicsFrameRate;

		// RenderLoop
		this.clock = new THREE.Clock();
		this.renderDelta = 0;
		this.logicDelta = 0;
		this.sinceLastFrame = 0;
		this.justRendered = false;

		// Stats (FPS, Frame time, Memory)
		this.stats = Stats();
		// Create right panel GUI
		this.createParamsGUI(scope);

		// Initialization
		this.inputManager = new InputManager(this, this.renderer.domElement);
		this.cameraOperator = new CameraOperator(this, this.camera, this.params.Mouse_Sensitivity);
		this.sky = new Sky(this);
		this.chunkManager = new ChunkManager(this, WorldConfig.CHUNK_SIZE, WorldConfig.CHUNK_UPDATE_INTERVAL);
		this.registerUpdatable(this.chunkManager);
		
		// Load requested map mode
		if (worldScenePath === undefined || worldScenePath === 'southeast-box')
		{
			this.activeMap = 'southeast-box';
			this.initSoutheastBox();
		}
		else
		{
			this.activeMap = String(worldScenePath);
			let loadingManager = new LoadingManager(this);
			loadingManager.onFinishedCallback = () =>
			{
				if (this.isDisposed) return;
				this.update(1, 1);
				this.setTimeScale(1);
				UIManager.setUserInterfaceVisible(true);
				UIManager.setLoadingScreenVisible(false);
			};
			loadingManager.loadGLTF(worldScenePath, (gltf) =>
				{
					if (this.isDisposed) return;
					this.loadScene(loadingManager, gltf);
				}
			);
		}

		this.render(this);
	}

	private initSoutheastBox(): void
	{
		this.southeastBoxMap = new SoutheastBoxMap(this);
		this.southeastBoxMap.build();

		const loadingManager = new LoadingManager(this);
		loadingManager.onFinishedCallback = () =>
		{
			if (this.isDisposed) return;
			this.update(1, 1);
			this.setTimeScale(1);
			UIManager.setUserInterfaceVisible(true);
			UIManager.setLoadingScreenVisible(false);
		};
		this.southeastBoxMap.spawnEntities(loadingManager);
	}

	// Update
	// Handles all logic updates.
	public update(timeStep: number, unscaledTimeStep: number): void
	{
		this.updatePhysics(timeStep);

		// Update registred objects
		this.updatables.forEach((entity) => {
			entity.update(timeStep, unscaledTimeStep);
		});

		// Lerp time scale
		this.params.Time_Scale = THREE.MathUtils.lerp(this.params.Time_Scale, this.timeScaleTarget, 0.2);

		// Physics debug
		if (this.params.Debug_Physics) this.cannonDebugRenderer.update();
	}

	public updatePhysics(timeStep: number): void
	{
		// Step the physics world (cap substeps to 2 to avoid mobile spiral-of-death)
		this.physicsWorld.step(this.physicsFrameTime, timeStep, 2);

		this.characters.forEach((char) => {
			if (this.isOutOfBounds(char.characterCapsule.body.position))
			{
				this.outOfBoundsRespawn(char.characterCapsule.body);
			}
		});

		this.vehicles.forEach((vehicle) => {
			if (this.isOutOfBounds(vehicle.rayCastVehicle.chassisBody.position))
			{
				vehicle.spawnPoint.getWorldPosition(_worldScratchPos);
				_worldScratchPos.y += 1;
				_worldScratchCannonPos.set(_worldScratchPos.x, _worldScratchPos.y, _worldScratchPos.z);
				this.outOfBoundsRespawn(vehicle.rayCastVehicle.chassisBody, _worldScratchCannonPos);
			}
		});
	}

	public getTerrainHeightAt(x: number, z: number): number
	{
		return this.southeastBoxMap ? this.southeastBoxMap.getGroundHeight(x, z) : 0;
	}

	public getRoadSurfaceHeightAt(x: number, z: number): number
	{
		return this.southeastBoxMap ? this.southeastBoxMap.getRoadSurfaceHeightAt(x, z) : -Infinity;
	}

	public isInWater(x: number, feetY: number, z: number): boolean
	{
		if (this.southeastBoxMap)
		{
			return this.southeastBoxMap.isWaterAt(x, feetY, z);
		}
		const seaLevel = this.waterLevel;
		if (feetY >= seaLevel - 0.35) return false;
		return this.getTerrainHeightAt(x, z) < seaLevel - 0.5;
	}

	public isOutOfBounds(position: CANNON.Vec3): boolean
	{
		if (this.southeastBoxMap)
		{
			return isOutsideWorldBounds(position.x, position.y, position.z);
		}

		let inside = position.x > -211.882 && position.x < 211.882 &&
					position.z > -169.098 && position.z < 153.232 &&
					position.y > 0.107;
		let belowSeaLevel = position.y < 14.989;

		return !inside && belowSeaLevel;
	}

	public outOfBoundsRespawn(body: CANNON.Body, position?: CANNON.Vec3): void
	{
		const seSpawn = this.southeastBoxMap?.getSpawnPosition();
		let newPos = position || (seSpawn
			? new CANNON.Vec3(seSpawn[0], seSpawn[1], seSpawn[2])
			: new CANNON.Vec3(1650, this.southeastBoxMap ? 20 : 16, 1550));
		let newQuat = new CANNON.Quaternion(0, 0, 0, 1);

		body.position.copy(newPos);
		body.interpolatedPosition.copy(newPos);
		body.quaternion.copy(newQuat);
		body.interpolatedQuaternion.copy(newQuat);
		body.velocity.setZero();
		body.angularVelocity.setZero();
	}

	/**
	 * Rendering loop.
	 * Implements fps limiter and frame-skipping
	 * Calls world's "update" function before rendering.
	 * @param {World} world 
	 */
	public render(world: World): void
	{
		if (this.isDisposed) return;

		this.requestDelta = this.clock.getDelta();

		this.rafId = requestAnimationFrame(() =>
		{
			if (!world.isDisposed)
			{
				world.render(world);
			}
		});

		// Getting timeStep
		let unscaledTimeStep = (this.requestDelta + this.renderDelta + this.logicDelta) ;
		let timeStep = unscaledTimeStep * this.params.Time_Scale;
		timeStep = Math.min(timeStep, 1 / 30);    // min 30 fps

		// Logic
		world.update(timeStep, unscaledTimeStep);

		// Measuring logic time
		this.logicDelta = this.clock.getDelta();

		// Frame limiting
		let interval = 1 / 60;
		this.sinceLastFrame += this.requestDelta + this.renderDelta + this.logicDelta;
		this.sinceLastFrame %= interval;

		// Stats end
		this.stats.end();
		this.stats.begin();

		// Actual rendering with lightweight selective Bloom / optional FXAA (lazy composer lifecycle)
		if (this.params.Bloom || this.params.FXAA)
		{
			if (!this.composer) this.ensureComposer();
			if (this.bloomPass) this.bloomPass.enabled = Boolean(this.params.Bloom);
			if (this.fxaaPass) this.fxaaPass.enabled = Boolean(this.params.FXAA);
			this.composer.render();
		}
		else
		{
			if (this.composer) this.disposeComposer();
			this.renderer.render(this.graphicsWorld, this.camera);
		}

		// Measuring render time
		this.renderDelta = this.clock.getDelta();
	}

	public setTimeScale(value: number): void
	{
		this.params.Time_Scale = value;
		this.timeScaleTarget = value;
	}

	public add(worldEntity: IWorldEntity): void
	{
		worldEntity.addToWorld(this);
		this.registerUpdatable(worldEntity);
	}

	public registerUpdatable(registree: IUpdatable): void
	{
		this.updatables.push(registree);
		this.updatables.sort((a, b) => (a.updateOrder > b.updateOrder) ? 1 : -1);
	}

	public remove(worldEntity: IWorldEntity): void
	{
		worldEntity.removeFromWorld(this);
		this.unregisterUpdatable(worldEntity);
	}

	public unregisterUpdatable(registree: IUpdatable): void
	{
		_.pull(this.updatables, registree);
	}

	public loadScene(loadingManager: LoadingManager, gltf: any): void
	{
		gltf.scene.updateMatrixWorld(true);

		gltf.scene.traverse((child) => {
			if (child.hasOwnProperty('userData'))
			{
				const isPhysicsHelper = child.userData.hasOwnProperty('data') && child.userData.data === 'physics';
				let isOceanMesh = false;

				if (child.type === 'Mesh')
				{
					Utils.setupMeshProperties(child);
					if (child.material && (!child.material.defines || !child.material.defines.USE_CSM))
					{
						this.sky.csm.setupMaterial(child.material);
					}

					if (child.material.name === 'ocean')
					{
						isOceanMesh = true;
					}

					if (!isPhysicsHelper && !isOceanMesh && !this.chunkManager.isPersistentGlobalMesh(child))
					{
						const center = this.chunkManager.getObjectWorldCenter(child);
						this.chunkManager.registerChunk(center.x, center.z, child, []);
					}
				}

				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'physics')
					{
						if (child.userData.hasOwnProperty('type')) 
						{
							const isGlobalCollider = this.chunkManager.isPersistentGlobalMesh(child);
							const colliderCenter = this.chunkManager.getObjectWorldCenter(child);

							// Convex doesn't work! Stick to boxes!
							if (child.userData.type === 'box')
							{
								let phys = new BoxCollider({size: new THREE.Vector3(child.scale.x, child.scale.y, child.scale.z)});
								phys.body.position.copy(Utils.cannonVector(child.position));
								phys.body.quaternion.copy(Utils.cannonQuat(child.quaternion));
								phys.body.computeAABB();

								phys.body.shapes.forEach((shape) => {
									shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
								});

								this.physicsWorld.addBody(phys.body);
								if (!isGlobalCollider)
								{
									this.chunkManager.registerPhysicsBody(phys.body, colliderCenter.x, colliderCenter.z);
								}
							}
							else if (child.userData.type === 'trimesh')
							{
								let phys = new TrimeshCollider(child, {});
								this.physicsWorld.addBody(phys.body);
								if (!isGlobalCollider)
								{
									this.chunkManager.registerPhysicsBody(phys.body, colliderCenter.x, colliderCenter.z);
								}
							}

							child.visible = false;
						}
					}

					if (child.userData.data === 'path')
					{
						this.paths.push(new Path(child));
					}

					if (child.userData.data === 'scenario')
					{
						this.scenarios.push(new Scenario(child, this));
					}
				}
			}
		});

		this.graphicsWorld.add(gltf.scene);

		// Launch default scenario
		let defaultScenarioID: string;
		for (const scenario of this.scenarios) {
			if (scenario.default) {
				defaultScenarioID = scenario.id;
				break;
			}
		}
		if (defaultScenarioID !== undefined) this.launchScenario(defaultScenarioID, loadingManager);

		// Apply initial spatial streaming zones immediately
		this.chunkManager.refreshZones(true);
	}
	
	public launchScenario(scenarioID: string, loadingManager?: LoadingManager): void
	{
		this.lastScenarioID = scenarioID;

		this.clearEntities();

		// Launch default scenario
		if (!loadingManager) loadingManager = new LoadingManager(this);
		for (const scenario of this.scenarios) {
			if (scenario.id === scenarioID || scenario.spawnAlways) {
				scenario.launch(loadingManager, this);
			}
		}
	}

	public restartScenario(): void
	{
		if (this.southeastBoxMap)
		{
			document.exitPointerLock();
			this.clearEntities();
			const loadingManager = new LoadingManager(this);
			loadingManager.onFinishedCallback = () =>
			{
				if (this.isDisposed) return;
				this.update(1, 1);
				this.setTimeScale(1);
				UIManager.setUserInterfaceVisible(true);
				UIManager.setLoadingScreenVisible(false);
			};
			this.southeastBoxMap.spawnEntities(loadingManager);
			return;
		}

		if (this.lastScenarioID !== undefined)
		{
			document.exitPointerLock();
			this.launchScenario(this.lastScenarioID);
		}
		else
		{
			console.warn('Can\'t restart scenario. Last scenarioID is undefined.');
		}
	}

	public clearEntities(): void
	{
		for (let i = 0; i < this.characters.length; i++) {
			this.remove(this.characters[i]);
			i--;
		}

		for (let i = 0; i < this.vehicles.length; i++) {
			this.remove(this.vehicles[i]);
			i--;
		}
	}

	/**
	 * Fully stops the 3D loop, removes all event listeners, disposes GPU/physics resources,
	 * and removes injected DOM elements so returning to the CRAY BOX launcher leaves zero leaks.
	 */
	public destroy(): void
	{
		if (this.isDisposed) return;
		this.isDisposed = true;

		if (this.rafId !== null)
		{
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}

		try { document.exitPointerLock(); } catch { /* ignore */ }

		window.removeEventListener('resize', this.boundOnWindowResize, false);

		this.inputManager?.destroy();
		this.clearEntities();

		if (this.cannonDebugRenderer)
		{
			try { this.cannonDebugRenderer.clearMeshes(); } catch { /* ignore */ }
			this.cannonDebugRenderer = undefined;
		}

		this.southeastBoxMap?.dispose();
		this.southeastBoxMap = null;

		this.chunkManager?.clear();
		this.sky?.dispose();
		this.disposeComposer();

		this.updatables.length = 0;
		this.scenarios.length = 0;
		this.paths.length = 0;

		if (this.gui)
		{
			try { this.gui.destroy(); } catch { /* ignore */ }
			this.gui = undefined;
		}
		document.querySelectorAll('.dg.ac, #dat-gui-container, #loading-screen, #ui-container, #statsBox').forEach((el) => {
			el.remove();
		});
		delete (window as any).captureTopDownMapSnapshot;

		if (this.renderer)
		{
			try {
				this.renderer.renderLists?.dispose();
				this.renderer.dispose();
				if (this.renderer.domElement?.parentNode)
				{
					this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
				}
			} catch { /* ignore */ }
		}
	}

	public scrollTheTimeScale(scrollAmount: number): void
	{
		// Changing time scale with scroll wheel
		const timeScaleBottomLimit = 0.003;
		const timeScaleChangeSpeed = 1.3;
	
		if (scrollAmount > 0)
		{
			this.timeScaleTarget /= timeScaleChangeSpeed;
			if (this.timeScaleTarget < timeScaleBottomLimit) this.timeScaleTarget = 0;
		}
		else
		{
			this.timeScaleTarget *= timeScaleChangeSpeed;
			if (this.timeScaleTarget < timeScaleBottomLimit) this.timeScaleTarget = timeScaleBottomLimit;
			this.timeScaleTarget = Math.min(this.timeScaleTarget, 1);
		}
	}

	public updateControls(controls: any): void
	{
		let html = '';
		html += '<h2 class="controls-title">Controls:</h2>';

		controls.forEach((row) =>
		{
			html += '<div class="ctrl-row">';
			row.keys.forEach((key) => {
				if (key === '+' || key === 'and' || key === 'or' || key === '&') html += '&nbsp;' + key + '&nbsp;';
				else html += '<span class="ctrl-key">' + key + '</span>';
			});

			html += '<span class="ctrl-desc">' + row.desc + '</span></div>';
		});

		const controlsEl = document.getElementById('controls');
		if (controlsEl) controlsEl.innerHTML = html;
	}

	private generateHTML(): void
	{
		// Remove stale injected nodes if any survived
		document.querySelectorAll('#loading-screen, #ui-container, #canvas').forEach((el) => el.remove());

		// Loader
		$(`	<div id="loading-screen" dir="rtl">
				<div id="loading-screen-background"></div>
				<h1 id="main-title" class="sb-font" dir="ltr">CRAY BOX</h1>
				<div class="cubeWrap">
					<div class="cube">
						<div class="faces1"></div>
						<div class="faces2"></div>     
					</div> 
				</div> 
				<div id="loading-text">جاري تجهيز Southeast BOX...</div>
			</div>
		`).appendTo('body');

		// UI
		$(`	<div id="ui-container" style="display: none;">
				<div class="left-panel">
					<div id="controls" class="panel-segment flex-bottom"></div>
				</div>
			</div>
		`).appendTo('body');

		// Canvas
		document.body.appendChild(this.renderer.domElement);
		this.renderer.domElement.id = 'canvas';
	}

	private createParamsGUI(scope: World): void
	{
		this.params = {
			Pointer_Lock: true,
			Mouse_Sensitivity: 0.3,
			Time_Scale: 1,
			Shadows: true,
			Bloom: true,
			FXAA: false,
			Debug_Physics: false,
			Debug_FPS: false,
			Sun_Elevation: 14,
			Sun_Rotation: 142,
		};

		const gui = new GUI.GUI();
		this.gui = gui;

		// Maps / Scenarios (CRAY BOX 4-Island Archipelago)
		this.scenarioGUIFolder = gui.addFolder('Maps');
		this.scenarioGUIFolder.add({ reset: () => scope.restartScenario() }, 'reset').name('Southeast BOX — إعادة التعيين');
		this.scenarioGUIFolder.add({ exp: () => (window as any).exportCrayboxBlueprint?.() }, 'exp').name('Export Blueprint JSON');
		this.scenarioGUIFolder.add({ snap: () => scope.captureTopDownMapSnapshot() }, 'snap').name('تصوير الخريطة من فوق');
		this.scenarioGUIFolder.open();
		(window as any).captureTopDownMapSnapshot = () => scope.captureTopDownMapSnapshot();

		// World
		let worldFolder = gui.addFolder('World');
		worldFolder.add(this.params, 'Time_Scale', 0, 1).listen()
			.onChange((value) =>
			{
				scope.timeScaleTarget = value;
			});
		worldFolder.add(this.params, 'Sun_Elevation', 0, 180).listen()
			.onChange((value) =>
			{
				scope.sky.phi = value;
			});
		worldFolder.add(this.params, 'Sun_Rotation', 0, 360).listen()
			.onChange((value) =>
			{
				scope.sky.theta = value;
			});

		// Input
		let settingsFolder = gui.addFolder('Settings');
		settingsFolder.add(this.params, 'Bloom')
			.onChange((enabled) =>
			{
				if (enabled || scope.params.FXAA) scope.ensureComposer();
				else scope.disposeComposer();
				if (scope.bloomPass) scope.bloomPass.enabled = Boolean(enabled);
			});
		settingsFolder.add(this.params, 'FXAA')
			.onChange((enabled) =>
			{
				if (enabled || scope.params.Bloom) scope.ensureComposer();
				else scope.disposeComposer();
				if (scope.fxaaPass) scope.fxaaPass.enabled = Boolean(enabled);
			});
		settingsFolder.add(this.params, 'Shadows')
			.onChange((enabled) =>
			{
				if (enabled)
				{
					this.sky.csm.lights.forEach((light) => {
						light.castShadow = true;
					});
				}
				else
				{
					this.sky.csm.lights.forEach((light) => {
						light.castShadow = false;
					});
				}
			});
		settingsFolder.add(this.params, 'Pointer_Lock')
			.onChange((enabled) =>
			{
				scope.inputManager.setPointerLock(enabled);
			});
		settingsFolder.add(this.params, 'Mouse_Sensitivity', 0, 1)
			.onChange((value) =>
			{
				scope.cameraOperator.setSensitivity(value, value * 0.8);
			});
		settingsFolder.add(this.params, 'Debug_Physics')
			.onChange((enabled) =>
			{
				if (enabled)
				{
					this.cannonDebugRenderer = new CannonDebugRenderer( this.graphicsWorld, this.physicsWorld );
				}
				else
				{
					this.cannonDebugRenderer.clearMeshes();
					this.cannonDebugRenderer = undefined;
				}

				scope.characters.forEach((char) =>
				{
					char.raycastBox.visible = enabled;
				});
			});
		settingsFolder.add(this.params, 'Debug_FPS')
			.onChange((enabled) =>
			{
				UIManager.setFPSVisible(enabled);
			});

		gui.open();
	}

	/**
	 * Capture a crisp 2048x2048 straight-overhead orthographic PNG of the entire
	 * 3600x3600 island & all custom roads with UI, radar, vehicles, and fog hidden
	 * for a single frame, auto-downloading as salafia_topdown_map.png.
	 */
	public captureTopDownMapSnapshot(): void
	{
		if (this.isDisposed || !this.renderer || !this.graphicsWorld) return;

		const SIZE = 2048;
		const HALF_SPAN = 2050; // Frames full 3600x3600 island + beaches + harbor piers + coastal water halo

		const uiSelectors = [
			'#mobile-hud',
			'#mobile-top-toolbar',
			'#mobile-perf-monitor',
			'#cb-export-blueprint-btn',
			'.dg.ac',
			'[data-testid="radar-minimap"]',
			'[data-testid="radar-fullmap"]',
			'#ui-container',
			'#statsBox',
		];
		const hiddenEls: { el: HTMLElement; prevVisibility: string }[] = [];
		const hiddenObjs: { obj: THREE.Object3D; prevVisible: boolean }[] = [];
		const hideObj = (obj?: THREE.Object3D | null) => {
			if (!obj) return;
			hiddenObjs.push({ obj, prevVisible: obj.visible });
			obj.visible = false;
		};

		const prevPixelRatio = this.renderer.getPixelRatio();
		const prevSize = new THREE.Vector2();
		this.renderer.getSize(prevSize);
		const prevFog = this.graphicsWorld.fog;

		try
		{
			// 1. Temporarily hide all UI buttons, menu, radar, and HUD
			for (const sel of uiSelectors)
			{
				document.querySelectorAll(sel).forEach((node) => {
					const el = node as HTMLElement;
					hiddenEls.push({ el, prevVisibility: el.style.visibility });
					el.style.visibility = 'hidden';
				});
			}

			// 2. Temporarily hide all vehicles, wheels, characters, and tire VFX
			for (const v of this.vehicles)
			{
				hideObj(v);
				if (v.wheels)
				{
					for (const w of v.wheels) hideObj(w.wheelObject);
				}
				hideObj(v.help);
			}
			for (const c of this.characters)
			{
				hideObj(c);
			}
			for (const child of this.graphicsWorld.children)
			{
				if (child.name === 'CarTireSkidMarks' || child.name === 'CarTireSmoke')
				{
					hideObj(child);
				}
			}

			// 3. Remove fog for crisp, haze-free overhead clarity
			this.graphicsWorld.fog = null;

			// 4. Render straight overhead at exact 2048x2048 (North -Z up, East +X right)
			const orthoCam = new THREE.OrthographicCamera(
				-HALF_SPAN,
				HALF_SPAN,
				HALF_SPAN,
				-HALF_SPAN,
				10,
				2600
			);
			orthoCam.position.set(0, 1200, 0);
			orthoCam.up.set(0, 0, -1);
			orthoCam.lookAt(0, 0, 0);
			orthoCam.updateMatrixWorld();

			this.renderer.setPixelRatio(1);
			this.renderer.setSize(SIZE, SIZE, false);
			this.renderer.render(this.graphicsWorld, orthoCam);

			// 5. Synchronously encode PNG and trigger automatic download
			const dataUrl = this.renderer.domElement.toDataURL('image/png');
			const link = document.createElement('a');
			link.href = dataUrl;
			link.download = 'salafia_topdown_map.png';
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
		}
		finally
		{
			// 6. Restore fog, scene objects, renderer size, UI, and re-render normal frame immediately
			this.graphicsWorld.fog = prevFog;
			for (const item of hiddenObjs)
			{
				item.obj.visible = item.prevVisible;
			}
			for (const item of hiddenEls)
			{
				item.el.style.visibility = item.prevVisibility;
			}
			this.renderer.setPixelRatio(prevPixelRatio);
			this.renderer.setSize(prevSize.x, prevSize.y, false);
			this.renderer.render(this.graphicsWorld, this.camera);
		}
	}

	private ensureComposer(): void
	{
		if (this.composer) return;
		const pixelRatio = Math.min(this.renderer.getPixelRatio(), 1);
		const width = Math.max(1, Math.floor(window.innerWidth * pixelRatio));
		const height = Math.max(1, Math.floor(window.innerHeight * pixelRatio));

		const renderPass = new RenderPass(this.graphicsWorld, this.camera);

		// Half-resolution selective Bloom targeting only high-luminance emissive elements
		// (sun glare, turbo exhaust flames, headlights & taillights) for 60+ FPS mobile speed.
		const bloomPass = new UnrealBloomPass(
			new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
			0.28,
			0.35,
			0.92
		);
		bloomPass.enabled = Boolean(this.params?.Bloom);

		// Apply ACES Filmic tone mapping (exposure 1.1) + linear-to-sRGB encoding for Three.js 0.113.0 composer output
		const outputPass = new ShaderPass(ACESOutputShader);
		outputPass.uniforms['exposure'].value = this.renderer.toneMappingExposure;

		const fxaaPass = new ShaderPass(FXAAShader);
		fxaaPass.material['uniforms'].resolution.value.set(1 / width, 1 / height);
		fxaaPass.enabled = Boolean(this.params?.FXAA);

		this.composer = new EffectComposer(this.renderer);
		this.composer.setSize(width, height);
		this.composer.addPass(renderPass);
		this.composer.addPass(bloomPass);
		this.composer.addPass(outputPass);
		this.composer.addPass(fxaaPass);
		this.bloomPass = bloomPass;
		this.outputPass = outputPass;
		this.fxaaPass = fxaaPass;
	}

	private disposeComposer(): void
	{
		if (!this.composer) return;
		try {
			if (Array.isArray(this.composer.passes))
			{
				for (const pass of this.composer.passes)
				{
					if (typeof pass.dispose === 'function') pass.dispose();
					if (pass.material?.dispose) pass.material.dispose();
				}
			}
			if (this.composer.renderTarget1) this.composer.renderTarget1.dispose();
			if (this.composer.renderTarget2) this.composer.renderTarget2.dispose();
			if (this.fxaaPass?.material?.dispose) this.fxaaPass.material.dispose();
			if (this.outputPass?.material?.dispose) this.outputPass.material.dispose();
			if (this.bloomPass && typeof this.bloomPass.dispose === 'function') this.bloomPass.dispose();
		} catch {
			// Safe cleanup
		}
		this.composer = undefined;
		this.bloomPass = undefined;
		this.outputPass = undefined;
		this.fxaaPass = undefined;
	}
}
