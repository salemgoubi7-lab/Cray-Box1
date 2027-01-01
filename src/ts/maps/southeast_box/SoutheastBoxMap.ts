import * as THREE from 'three';
import * as CANNON from 'cannon';
import { World } from '../../world/World';
import { LoadingManager } from '../../core/LoadingManager';
import { CharacterSpawnPoint } from '../../world/CharacterSpawnPoint';
import { VehicleSpawnPoint } from '../../world/VehicleSpawnPoint';
import { CollisionGroups } from '../../enums/CollisionGroups';
import { getSharedCannonMaterial } from '../../physics/SharedPhysicsMaterials';
import { WorldConfig } from '../../config/WorldConfig';
import { OceanVertexShader, OceanFragmentShader } from '../../../lib/shaders/OceanShader';
import {
	DEFAULT_ISLAND_SPAWN,
	OCEAN_DEPTH_HALF,
	OCEAN_DEPTH_SPAN,
	OCEAN_DEPTH_TEX_RES,
	PHYSICS_GRID_HALF,
	PHYSICS_GRID_RES,
	PHYSICS_GRID_SIZE,
	buildIslandHeightGrid,
	buildOceanDepthData,
	getIslandGroundHeight,
	sampleIslandGridHeight,
} from './SoutheastBoxIsland';
import {
	EXACT_OUTER_COAST_XZ,
	HARBOR_PIERS,
	ISLAND_WORLD_SIZE,
} from './exactCoastline';
import {
	HARBOR_PIER_BOTTOM_Y,
	HARBOR_PIER_TOP_Y,
	SCULPTED_HARBOR_PIER_TOP_Y,
	SCULPTED_HARBOR_WALL_TOP_Y,
	buildHarborSeawallAndPiers,
	buildTerrainAndSeawall,
} from './TerrainAndSeawall';
import {
	SALAFIA_ROADS_RAW,
	SalafiaRoadEntry,
	SalafiaRoadsFile,
	ScaledSalafiaRoad,
	scaleSalafiaRoads,
} from '../../../data/salafiaRoadsData';
import {
	BuiltSalafiaRoads,
	buildRadarOverlayFromSalafiaRoads,
	buildSalafiaRoads,
} from './SalafiaRoads';
import { RadarMapUI } from '../../ui/RadarMapUI';
import {
	HeightmapSampler,
	SALAFIA_HEIGHTMAP_URL,
	SculptedTerrainResult,
	TERRAIN_GRID_RES,
	TERRAIN_HALF_SIZE,
	TERRAIN_WORLD_SIZE,
	buildElevatedRoadsAndCarveTerrain,
	buildSculptedTerrainGeometry,
	loadSalafiaHeightmap,
} from '../../../world/TerrainElevation';
import { BuiltCraywoodSign, buildCraywoodSign } from '../../../world/CraywoodSign';
import {
	getSharedTerrainNormalMap,
	getSharedTerrainRoughnessMap,
} from '../../materials/MaterialFactory';

export const SOUTHEAST_BOX_SIZE = WorldConfig.WORLD_SIZE;
export const SOUTHEAST_BOX_HALF = WorldConfig.WORLD_HALF;

/** Lightweight Cannon.js Heightfield collider resolution (128x128 = 4x fewer physics cells than 256x256). */
const TERRAIN_PHYSICS_GRID_RES = 128;

/**
 * GTA San Andreas-scale Southeast BOX (3600x3600 m centered at 0,0):
 * - 128x128 grayscale heightmap-sculpted visual terrain (0..45m) with elevation/slope PBR vertex colors
 * - Road-conforming spline elevation & smoothstep roadbed carving (zero floating/clipping)
 * - U-shaped Southern Harbor seawall & 5 concrete piers locked cleanly at sea level (Y = 0.0)
 * - Single GPU GLSL ocean plane with 1024x1024 depth texture over 5400x5400 m
 * - 1:1 synchronized 128x128 Cannon.js Heightfield built from the same getTerrainHeight(x, z)
 * - Purely visual merged BufferGeometry custom road pipeline (SalafiaRoads.ts, 12u step, clean curbs)
 */
export class SoutheastBoxMap {
	private world: World;
	private rootGroup: THREE.Group = new THREE.Group();
	private ownedBodies: CANNON.Body[] = [];
	private spawnAnchors: THREE.Object3D[] = [];
	private ownedGeometries: THREE.BufferGeometry[] = [];
	private ownedMaterials: THREE.Material[] = [];
	private ownedTextures: THREE.Texture[] = [];
	private oceanMaterial: THREE.ShaderMaterial | null = null;
	private oceanUpdater: { updateOrder: number; update: (ts: number, uts: number) => void } | null = null;
	private heightGrid: number[][] | null = null;
	private heightmapSampler: HeightmapSampler | null = null;
	private sculptedTerrain: SculptedTerrainResult | null = null;
	private terrainMesh: THREE.Mesh | null = null;
	private terrainMaterial: THREE.MeshStandardMaterial | null = null;
	private terrainHeightBody: CANNON.Body | null = null;
	private craywoodSign: BuiltCraywoodSign | null = null;
	private currentRoads: ScaledSalafiaRoad[] = [];
	private radarMap: RadarMapUI | null = null;
	private roadLayer: BuiltSalafiaRoads | null = null;
	private exportButton: HTMLButtonElement | null = null;
	private drawCallReportTimer: number | null = null;
	private built: boolean = false;
	private disposed: boolean = false;

	constructor(world: World) {
		this.world = world;
		this.rootGroup.name = 'SoutheastBoxCleanIslandWorld';
	}

	public build(): void {
		this.world.waterLevel = WorldConfig.SEA_LEVEL;
		this.world.graphicsWorld.background = new THREE.Color(WorldConfig.FOG_COLOR);
		this.world.graphicsWorld.fog = new THREE.FogExp2(
			WorldConfig.FOG_COLOR,
			WorldConfig.FOG_DENSITY
		);

		if (this.world.sky) {
			this.world.sky.phi = 14;
			this.world.sky.theta = 142;
		}

		this.world.graphicsWorld.add(this.rootGroup);
		this.mountExportButton();

		(window as any).getTerrainHeightAt = (x: number, z: number) => this.getGroundHeight(x, z);
		(window as any).CRAYBOX_CAMERA = this.world.camera;
		(window as any).CRAYBOX_WORLD = this.world;
	}

	public spawnEntities(loadingManager: LoadingManager): void {
		if (this.built) {
			this.placeActors(loadingManager);
			return;
		}

		const tracker = loadingManager.addLoadingEntry('southeast-box:clean-island');
		const hmTracker = loadingManager.addLoadingEntry('southeast-box:heightmap');
		const scaledRoads = scaleSalafiaRoads(SALAFIA_ROADS_RAW);
		this.currentRoads = scaledRoads;

		// 1. Mount ocean, radar overlay, blueprint export, and live road reload API immediately
		this.buildOcean();
		const mapOverlay = buildRadarOverlayFromSalafiaRoads(scaledRoads);
		if (!this.radarMap) {
			this.radarMap = new RadarMapUI(this.world, mapOverlay);
		}
		this.setupBlueprintAndGlobals(scaledRoads);
		this.built = true;
		loadingManager.doneLoading(tracker);

		// 2. Load 1024x1024 grayscale heightmap, carve roads, rebuild 256x256 mesh & physics
		loadSalafiaHeightmap(SALAFIA_HEIGHTMAP_URL)
			.then((sampler) => {
				if (this.disposed) return;
				this.heightmapSampler = sampler;

				// Harbor seawall & 5 concrete piers locked cleanly at sea level (Y = 0.0)
				const harbor = buildHarborSeawallAndPiers(
					this.world.sky?.csm ?? null,
					SCULPTED_HARBOR_WALL_TOP_Y,
					SCULPTED_HARBOR_PIER_TOP_Y
				);
				this.rootGroup.add(harbor.seawallMesh);
				this.rootGroup.add(harbor.piersGroup);
				this.ownedGeometries.push(...harbor.geometries);
				this.ownedMaterials.push(...harbor.materials);
				this.ownedTextures.push(...harbor.textures);
				this.buildHarborPierPhysics(harbor.pierTopY);

				this.applySculptedTerrainAndRoads(this.currentRoads, sampler);
				this.placeActors(loadingManager);
				this.scheduleDrawCallReport();
				loadingManager.doneLoading(hmTracker);
			})
			.catch((err) => {
				if (this.disposed) return;
				console.warn('[SoutheastBOX] Heightmap load failed, falling back to flat island:', err);
				this.assembleFlatFallback(this.currentRoads);
				this.placeActors(loadingManager);
				this.scheduleDrawCallReport();
				loadingManager.doneLoading(hmTracker);
			});
	}

	private applySculptedTerrainAndRoads(
		roads: ScaledSalafiaRoad[],
		sampler: HeightmapSampler
	): void {
		// Clean up previous sculpted terrain mesh, physics body, and roads
		if (this.terrainMesh) {
			this.rootGroup.remove(this.terrainMesh);
			try { this.terrainMesh.geometry.dispose(); } catch { /* noop */ }
			this.terrainMesh = null;
		}
		if (this.terrainMaterial) {
			try { this.terrainMaterial.dispose(); } catch { /* noop */ }
			this.terrainMaterial = null;
		}
		if (this.terrainHeightBody) {
			this.removePhysicsBody(this.terrainHeightBody);
			this.terrainHeightBody = null;
		}
		if (this.craywoodSign) {
			this.rootGroup.remove(this.craywoodSign.group);
			for (const g of this.craywoodSign.geometries) { try { g.dispose(); } catch { /* noop */ } }
			for (const m of this.craywoodSign.materials) { try { m.dispose(); } catch { /* noop */ } }
			this.craywoodSign = null;
		}

		// Sculpt 128x128 terrain + 12u spline roads + cross-width maxH anti-bury pass (single source of truth)
		const sculpted = buildElevatedRoadsAndCarveTerrain(sampler, roads, TERRAIN_GRID_RES);
		this.sculptedTerrain = sculpted;
		this.heightGrid = null;

		const geo = buildSculptedTerrainGeometry(sculpted);
		const mat = new THREE.MeshStandardMaterial({
			name: 'SalafiaSculptedTerrainMat',
			vertexColors: true,
			flatShading: false,
			normalMap: getSharedTerrainNormalMap(),
			normalScale: new THREE.Vector2(1.15, 1.15),
			roughnessMap: getSharedTerrainRoughnessMap(),
			roughness: 0.94,
			metalness: 0.02,
			side: THREE.FrontSide,
		});
		if (this.world.sky?.csm) {
			this.world.sky.csm.setupMaterial(mat);
		}
		const mesh = new THREE.Mesh(geo, mat);
		mesh.name = 'SoutheastBoxSculptedTerrain';
		mesh.receiveShadow = true;
		mesh.castShadow = false;
		mesh.matrixAutoUpdate = false;
		mesh.updateMatrix();
		this.rootGroup.add(mesh);
		this.terrainMesh = mesh;
		this.terrainMaterial = mat;

		// Rebuild 1:1 synchronized 128x128 Cannon.js Heightfield using Math.max(terrainHeight, roadSurfaceHeight)
		const getSurfaceHeight = (x: number, z: number) =>
			Math.max(sculpted.sampleHeight(x, z), sculpted.sampleRoadSurfaceHeight(x, z));
		this.buildSculptedHeightfieldPhysics(getSurfaceHeight);

		// Mount purely visual roads conforming above terrain (maxH + 0.25) with clean low curbs (no gray skirts)
		this.mountSalafiaRoads(roads, sculpted);

		// Mount giant white Low-Poly CRAYWOOD sign on the enlarged northern mountain (Y ≈ 55-65)
		const sign = buildCraywoodSign(sculpted.sampleHeight, this.world.sky?.csm ?? null);
		this.rootGroup.add(sign.group);
		this.craywoodSign = sign;

		const bp = (window as any).CRAYBOX_BLUEPRINT;
		if (bp) {
			bp.roads = roads;
			bp.terrainStats = sculpted.stats;
			bp.craywoodSign = {
				letters: sign.letterCount,
				totalSpan: sign.totalSpan,
				placements: sign.letterPlacements,
			};
		}
		console.info('[SoutheastBOX] Low-Poly terrain + CRAYWOOD sign ready:', {
			terrain: sculpted.stats,
			physicsHeightfieldRes: TERRAIN_PHYSICS_GRID_RES,
			roadsVisualOnly: true,
			signLetters: sign.letterCount,
		});
	}

	private assembleFlatFallback(scaledRoads: ScaledSalafiaRoad[]): void {
		const grid = buildIslandHeightGrid();
		this.heightGrid = grid;
		this.buildHeightfieldPhysics(grid);
		this.buildHarborPierPhysics(HARBOR_PIER_TOP_Y);

		const terrain = buildTerrainAndSeawall(this.world.sky?.csm ?? null);
		this.rootGroup.add(terrain.islandMesh);
		this.rootGroup.add(terrain.seawallMesh);
		this.rootGroup.add(terrain.beachSlopeMesh);
		this.rootGroup.add(terrain.piersGroup);
		this.ownedGeometries.push(...terrain.geometries);
		this.ownedMaterials.push(...terrain.materials);
		this.ownedTextures.push(...terrain.textures);

		this.mountSalafiaRoads(scaledRoads, null);
	}

	private setupBlueprintAndGlobals(scaledRoads: ScaledSalafiaRoad[]): void {
		(window as any).loadSalafiaRoads = (
			input: SalafiaRoadsFile | readonly SalafiaRoadEntry[],
			scale: number = 3.0
		) => {
			const next = scaleSalafiaRoads(input, scale);
			this.currentRoads = next;
			if (this.heightmapSampler) {
				this.applySculptedTerrainAndRoads(next, this.heightmapSampler);
			} else {
				this.mountSalafiaRoads(next, null);
			}
			this.radarMap?.setRoads(buildRadarOverlayFromSalafiaRoads(next));
			return { roadCount: next.length };
		};

		(window as any).CRAYBOX_BLUEPRINT = {
			version: 7,
			name: 'Southeast BOX — 3600x3600m Heightmap-Sculpted Island & Southern Harbor',
			worldSize: WorldConfig.WORLD_SIZE,
			islandScaleMeters: ISLAND_WORLD_SIZE,
			center: [0, 0],
			waterLevel: WorldConfig.SEA_LEVEL,
			islandBaseY: WorldConfig.ISLAND_BASE_Y,
			heightmapUrl: SALAFIA_HEIGHTMAP_URL,
			exactOuterCoastXZ: EXACT_OUTER_COAST_XZ,
			harborPiers: HARBOR_PIERS,
			roads: scaledRoads,
			bridges: [],
			spawn: DEFAULT_ISLAND_SPAWN,
		};
		(window as any).exportCrayboxBlueprint = () => {
			const payload = (window as any).CRAYBOX_BLUEPRINT;
			if (!payload) return;
			const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = 'craybox_blueprint.json';
			document.body.appendChild(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
		};
	}

	/* --------------------------------------------------------- 2. GPU Ocean */
	private buildOcean(): void {
		const res = OCEAN_DEPTH_TEX_RES;
		const depthData = buildOceanDepthData(res);
		const depthTex = new THREE.DataTexture(depthData, res, res, THREE.RGBAFormat);
		depthTex.flipY = false;
		depthTex.magFilter = THREE.LinearFilter;
		depthTex.minFilter = THREE.LinearFilter;
		depthTex.wrapS = THREE.ClampToEdgeWrapping;
		depthTex.wrapT = THREE.ClampToEdgeWrapping;
		depthTex.needsUpdate = true;

		const oceanGeo = new THREE.PlaneBufferGeometry(
			WorldConfig.WORLD_SIZE,
			WorldConfig.WORLD_SIZE,
			WorldConfig.OCEAN_SEGMENTS,
			WorldConfig.OCEAN_SEGMENTS
		);
		oceanGeo.rotateX(-Math.PI / 2);

		const toLinear = (hex: number) => new THREE.Color(hex).convertSRGBToLinear();
		const sunInit = this.world.sky?.sunPosition
			? this.world.sky.sunPosition.clone().normalize()
			: new THREE.Vector3(0.5, 0.7, 0.4).normalize();

		const oceanMat = new THREE.ShaderMaterial({
			vertexShader: OceanVertexShader,
			fragmentShader: OceanFragmentShader,
			transparent: true,
			depthWrite: false,
			side: THREE.FrontSide,
			uniforms: {
				uTime: { value: 0 },
				uSunDirection: { value: sunInit },
				uSunColor: { value: toLinear(WorldConfig.SUN_COLOR) },
				uShallowColor: { value: toLinear(WorldConfig.WATER_SHALLOW_COLOR) },
				uMidColor: { value: toLinear(WorldConfig.WATER_MID_COLOR) },
				uDeepColor: { value: toLinear(WorldConfig.WATER_DEEP_COLOR) },
				uFoamColor: { value: toLinear(WorldConfig.WATER_FOAM_COLOR) },
				uSkyHorizonColor: { value: toLinear(WorldConfig.SKY_HORIZON_COLOR) },
				uSkyZenithColor: { value: toLinear(WorldConfig.SKY_TOP_COLOR) },
				uFogColor: { value: toLinear(WorldConfig.FOG_COLOR) },
				uFogDensity: { value: WorldConfig.FOG_DENSITY },
				uWorldSize: { value: OCEAN_DEPTH_SPAN },
				uWorldHalf: { value: OCEAN_DEPTH_HALF },
				uDepthMap: { value: depthTex },
			},
		});

		const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
		oceanMesh.name = 'SoutheastBoxOcean';
		oceanMesh.position.set(0, WorldConfig.SEA_LEVEL, 0);
		oceanMesh.renderOrder = 2;
		oceanMesh.matrixAutoUpdate = false;
		oceanMesh.updateMatrix();

		this.oceanMaterial = oceanMat;
		const sunScratch = new THREE.Vector3();
		this.oceanUpdater = {
			updateOrder: 12,
			update: (dt: number) => {
				if (!this.oceanMaterial) return;
				this.oceanMaterial.uniforms.uTime.value += dt;
				if (this.world.sky?.sunPosition && this.world.sky.sunPosition.lengthSq() > 0) {
					sunScratch.copy(this.world.sky.sunPosition).normalize();
					this.oceanMaterial.uniforms.uSunDirection.value.copy(sunScratch);
				}
			},
		};
		this.world.registerUpdatable(this.oceanUpdater);

		this.ownedGeometries.push(oceanGeo);
		this.ownedMaterials.push(oceanMat);
		this.ownedTextures.push(depthTex);
		this.rootGroup.add(oceanMesh);
	}

	/* ------------- 3. Exact 1:1 Synchronized 128x128 Cannon.js Heightfield */
	private buildSculptedHeightfieldPhysics(getTerrainHeight: (x: number, z: number) => number): void {
		// Exact synchronized Cannon.js Heightfield alignment for Three.js terrain (3600 x 3600)
		const size = TERRAIN_WORLD_SIZE;
		const segments = TERRAIN_PHYSICS_GRID_RES; // 128x128 grid matching visual terrain 1:1
		const elementSize = size / segments;
		const matrix: number[][] = [];

		// Cannon.js Heightfield expects X as outer loop and -Z as inner loop when rotated -PI/2 on X
		let minH = 0;
		for (let i = 0; i <= segments; i++) {
			const row: number[] = [];
			const x = -size / 2 + i * elementSize;
			for (let j = 0; j <= segments; j++) {
				const z = size / 2 - j * elementSize; // Inverted Z to match Three.js world space
				const h = getTerrainHeight(x, z);
				if (h < minH) minH = h;
				row.push(h);
			}
			matrix.push(row);
		}

		// Shift positive internally (compensated by body.position.y = -heightOffset) to prevent
		// cannon.js 0.6.2 from logging thousands of inverted convex pillar warnings on seabed cells.
		const heightOffset = minH < 0 ? Math.ceil(-minH) + 20 : 0;
		if (heightOffset > 0) {
			for (let i = 0; i <= segments; i++) {
				const row = matrix[i];
				for (let j = 0; j <= segments; j++) {
					row[j] += heightOffset;
				}
			}
		}

		const hfShape = new CANNON.Heightfield(matrix, { elementSize, minValue: 0 });
		hfShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;

		const hfBody = new CANNON.Body({
			mass: 0,
			material: getSharedCannonMaterial('groundMat', 0.45),
		});
		hfBody.addShape(hfShape);
		hfBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
		hfBody.position.set(-size / 2, -heightOffset, size / 2);
		hfBody.computeAABB();
		this.world.physicsWorld.addBody(hfBody);
		this.terrainHeightBody = hfBody;
	}

	/* --------------------------------- 3a. Fallback Flat Cannon.js Heightfield */
	private buildHeightfieldPhysics(grid: number[][]): void {
		const res = PHYSICS_GRID_RES;
		const size = PHYSICS_GRID_SIZE;
		const half = PHYSICS_GRID_HALF;

		let minGridH = 0;
		for (let zi = 0; zi <= res; zi += 1) {
			for (let xi = 0; xi <= res; xi += 1) {
				if (grid[zi][xi] < minGridH) minGridH = grid[zi][xi];
			}
		}
		const HEIGHT_OFFSET = Math.max(50, Math.ceil(-minGridH) + 20);
		const elementSize = size / res;
		const matrix: number[][] = [];
		for (let xi = 0; xi <= res; xi += 1) {
			const column: number[] = [];
			for (let yi = 0; yi <= res; yi += 1) {
				const zi = res - yi;
				column.push(grid[zi][xi] + HEIGHT_OFFSET);
			}
			matrix.push(column);
		}

		const hfShape = new CANNON.Heightfield(matrix, { elementSize, minValue: 0 });
		hfShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;

		const terrainBody = new CANNON.Body({
			mass: 0,
			material: getSharedCannonMaterial('groundMat', 0.45),
		});
		terrainBody.addShape(hfShape);
		terrainBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
		terrainBody.position.set(-half, -HEIGHT_OFFSET, half);
		terrainBody.computeAABB();
		this.world.physicsWorld.addBody(terrainBody);
		this.ownedBodies.push(terrainBody);
	}

	/* ------------------------------------ 3b. Static Southern Harbor Piers */
	private buildHarborPierPhysics(pierTopY: number = HARBOR_PIER_TOP_Y): void {
		const groundMat = getSharedCannonMaterial('groundMat', 0.55);
		const pierHeight = pierTopY - HARBOR_PIER_BOTTOM_Y;
		const centerY = HARBOR_PIER_BOTTOM_Y + pierHeight * 0.5;

		for (const pier of HARBOR_PIERS) {
			const shape = new CANNON.Box(
				new CANNON.Vec3(pier.length * 0.5, pierHeight * 0.5, pier.width * 0.5)
			);
			shape.collisionFilterGroup = CollisionGroups.Default;
			const body = new CANNON.Body({ mass: 0, material: groundMat });
			body.position.set(pier.x, centerY, pier.z);
			body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), pier.yaw);
			body.addShape(shape);
			body.computeAABB();
			this.world.physicsWorld.addBody(body);
			this.ownedBodies.push(body);
		}
	}

	/* ------------------------------ 3c. Purely Visual Merged Custom Salafia Roads */
	private mountSalafiaRoads(
		roads: ScaledSalafiaRoad[],
		sculpted: SculptedTerrainResult | null
	): void {
		if (this.roadLayer) {
			this.rootGroup.remove(this.roadLayer.group);
			for (const g of this.roadLayer.geometries) { try { g.dispose(); } catch { /* noop */ } }
			for (const m of this.roadLayer.materials) { try { m.dispose(); } catch { /* noop */ } }
			for (const t of this.roadLayer.textures) { try { t.dispose(); } catch { /* noop */ } }
			this.roadLayer = null;
		}
		if (roads.length === 0) return;
		const built = buildSalafiaRoads(
			roads,
			this.world.sky?.csm ?? null,
			sculpted?.elevatedRoads
		);
		this.rootGroup.add(built.group);
		this.roadLayer = built;
	}

	/* ---------------------------------------------- 4. Draw-Call Console Log */
	private scheduleDrawCallReport(): void {
		if (this.drawCallReportTimer !== null) window.clearTimeout(this.drawCallReportTimer);
		this.drawCallReportTimer = window.setTimeout(() => {
			if (this.disposed) return;
			const info = this.world.renderer?.info;
			if (!info) return;
			console.info('[SoutheastBOX] renderer.info.render report:', {
				calls: info.render.calls,
				triangles: info.render.triangles,
				lines: info.render.lines,
				geometries: info.memory.geometries,
				textures: info.memory.textures,
			});
			(window as any).CRAYBOX_RENDER_STATS = {
				calls: info.render.calls,
				triangles: info.render.triangles,
				lines: info.render.lines,
				geometries: info.memory.geometries,
				textures: info.memory.textures,
			};
		}, 1200);
	}

	/* --------------------------------------------------------- 5. Actor Spawn */
	private placeActors(loadingManager: LoadingManager): void {
		this.spawnAnchors.forEach((a) => this.world.graphicsWorld.remove(a));
		this.spawnAnchors = [];

		const sp = DEFAULT_ISLAND_SPAWN;
		const pX = sp.player[0];
		const pZ = sp.player[2];
		const pY = this.getGroundHeight(pX, pZ) + 1.0;

		const cX = sp.car[0];
		const cZ = sp.car[2];
		const cY = this.getGroundHeight(cX, cZ) + 0.85;

		const hX = sp.helicopter[0];
		const hZ = sp.helicopter[2];
		const hY = this.getGroundHeight(hX, hZ) + 1.25;

		const playerAnchor = new THREE.Object3D();
		playerAnchor.position.set(pX, pY, pZ);
		this.world.graphicsWorld.add(playerAnchor);
		this.spawnAnchors.push(playerAnchor);
		new CharacterSpawnPoint(playerAnchor).spawn(loadingManager, this.world);

		const carAnchor = new THREE.Object3D();
		carAnchor.position.set(cX, cY, cZ);
		carAnchor.rotation.set(0, Math.PI * 0.25, 0);
		this.world.graphicsWorld.add(carAnchor);
		this.spawnAnchors.push(carAnchor);
		const carSpawn = new VehicleSpawnPoint(carAnchor);
		carSpawn.type = 'car';
		carSpawn.spawn(loadingManager, this.world);

		const heliAnchor = new THREE.Object3D();
		heliAnchor.position.set(hX, hY, hZ);
		heliAnchor.rotation.set(0, Math.PI * 0.12, 0);
		this.world.graphicsWorld.add(heliAnchor);
		this.spawnAnchors.push(heliAnchor);
		const heliSpawn = new VehicleSpawnPoint(heliAnchor);
		heliSpawn.type = 'heli';
		heliSpawn.spawn(loadingManager, this.world);

		if (this.world.cameraOperator) {
			const dx = sp.lookAt[0] - pX;
			const dz = sp.lookAt[2] - pZ;
			this.world.cameraOperator.theta = (Math.atan2(dx, dz) * 180) / Math.PI;
			this.world.cameraOperator.phi = 16;
			this.world.cameraOperator.target.set(pX, pY + 0.8, pZ);
		}
	}

	/* ------------------------------------------- 6. Export Blueprint JSON UI */
	private mountExportButton(): void {
		if (document.getElementById('cb-export-blueprint-btn')) return;
		const btn = document.createElement('button');
		btn.id = 'cb-export-blueprint-btn';
		btn.type = 'button';
		btn.textContent = 'تصدير المخطط JSON';
		btn.style.cssText =
			'position:fixed;left:12px;top:186px;z-index:25;' +
			'padding:6px 11px;border-radius:8px;border:1px solid rgba(245,158,11,0.55);' +
			'background:rgba(16,18,22,0.82);color:#fbbf24;' +
			'font-family:Cairo,sans-serif;font-size:11px;font-weight:700;' +
			'cursor:pointer;backdrop-filter:blur(6px);transition:opacity 0.2s;';
		btn.addEventListener('click', () => (window as any).exportCrayboxBlueprint?.());
		document.body.appendChild(btn);
		this.exportButton = btn;
	}

	public getGroundHeight(x: number, z: number): number {
		if (this.sculptedTerrain) {
			return Math.max(
				this.sculptedTerrain.sampleHeight(x, z),
				this.sculptedTerrain.sampleRoadSurfaceHeight(x, z)
			);
		}
		if (this.heightGrid) {
			return sampleIslandGridHeight(this.heightGrid, x, z);
		}
		return getIslandGroundHeight(x, z);
	}

	public getRoadSurfaceHeightAt(x: number, z: number): number {
		return this.sculptedTerrain ? this.sculptedTerrain.sampleRoadSurfaceHeight(x, z) : -Infinity;
	}

	public isWaterAt(x: number, feetY: number, z: number): boolean {
		const seaLevel = this.world.waterLevel;
		if (feetY >= seaLevel - 0.35) return false;
		return this.getGroundHeight(x, z) < seaLevel - 0.5;
	}

	public getSpawnPosition(): [number, number, number] {
		const x = DEFAULT_ISLAND_SPAWN.player[0];
		const z = DEFAULT_ISLAND_SPAWN.player[2];
		return [x, this.getGroundHeight(x, z) + 1.0, z];
	}

	private removePhysicsBody(body: CANNON.Body): void {
		try {
			if (typeof this.world.physicsWorld?.removeBody === 'function') {
				this.world.physicsWorld.removeBody(body);
			} else {
				this.world.physicsWorld?.remove(body);
			}
		} catch { /* safe cleanup */ }
	}

	public dispose(): void {
		this.disposed = true;
		if (this.drawCallReportTimer !== null) {
			window.clearTimeout(this.drawCallReportTimer);
			this.drawCallReportTimer = null;
		}
		const w = window as any;
		delete w.getTerrainHeightAt;
		delete w.CRAYBOX_CAMERA;
		delete w.CRAYBOX_WORLD;
		delete w.CRAYBOX_BLUEPRINT;
		delete w.exportCrayboxBlueprint;
		delete w.loadSalafiaRoads;
		delete w.CRAYBOX_RENDER_STATS;

		if (this.roadLayer) {
			this.rootGroup.remove(this.roadLayer.group);
			for (const g of this.roadLayer.geometries) { try { g.dispose(); } catch { /* noop */ } }
			for (const m of this.roadLayer.materials) { try { m.dispose(); } catch { /* noop */ } }
			for (const t of this.roadLayer.textures) { try { t.dispose(); } catch { /* noop */ } }
			this.roadLayer = null;
		}

		if (this.craywoodSign) {
			this.rootGroup.remove(this.craywoodSign.group);
			for (const g of this.craywoodSign.geometries) { try { g.dispose(); } catch { /* noop */ } }
			for (const m of this.craywoodSign.materials) { try { m.dispose(); } catch { /* noop */ } }
			this.craywoodSign = null;
		}

		if (this.terrainMesh) {
			this.rootGroup.remove(this.terrainMesh);
			try { this.terrainMesh.geometry.dispose(); } catch { /* noop */ }
			this.terrainMesh = null;
		}
		if (this.terrainMaterial) {
			try { this.terrainMaterial.dispose(); } catch { /* noop */ }
			this.terrainMaterial = null;
		}
		if (this.terrainHeightBody) {
			this.removePhysicsBody(this.terrainHeightBody);
			this.terrainHeightBody = null;
		}
		this.sculptedTerrain = null;
		this.heightmapSampler = null;

		if (this.oceanUpdater) {
			const idx = this.world.updatables.indexOf(this.oceanUpdater);
			if (idx !== -1) this.world.updatables.splice(idx, 1);
			this.oceanUpdater = null;
		}
		this.oceanMaterial = null;
		this.heightGrid = null;

		if (this.radarMap) {
			this.radarMap.dispose();
			this.radarMap = null;
		}
		if (this.exportButton) {
			this.exportButton.remove();
			this.exportButton = null;
		}
		for (const body of this.ownedBodies) {
			this.removePhysicsBody(body);
		}
		this.ownedBodies = [];
		for (const anchor of this.spawnAnchors) {
			anchor.parent?.remove(anchor);
		}
		this.spawnAnchors = [];
		this.rootGroup.parent?.remove(this.rootGroup);
		for (const geo of this.ownedGeometries) {
			try { geo.dispose(); } catch { /* safe cleanup */ }
		}
		this.ownedGeometries = [];
		for (const mat of this.ownedMaterials) {
			try { mat.dispose(); } catch { /* safe cleanup */ }
		}
		this.ownedMaterials = [];
		for (const tex of this.ownedTextures) {
			try { tex.dispose(); } catch { /* safe cleanup */ }
		}
		this.ownedTextures = [];
		if (this.world.graphicsWorld) {
			this.world.graphicsWorld.fog = null;
			this.world.graphicsWorld.background = null;
		}
	}
}
