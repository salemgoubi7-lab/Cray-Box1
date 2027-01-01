/**
 * Embedded custom road network for Salafia City from city-layout-1200m__1__0ea003b3.json
 * (salafia_roads.json). Loads instantaneously with zero fetch requests.
 *
 * Every road point's x and z coordinate is scaled by SALAFIA_ROAD_SCALE (3.0x) to align
 * 100% with the 3600 x 3600 unit island coastline and Southern Harbor:
 * - City streets: 14.0 units wide
 * - Main avenues: 20.0 units wide
 * - Concrete curbs: 0.08 units tall (low beveled profile, no physics collider)
 */

export const SALAFIA_ROAD_SCALE = 3.0;
export const SALAFIA_STREET_WIDTH = 14.0;
export const SALAFIA_AVENUE_WIDTH = 20.0;
export const SALAFIA_CURB_HEIGHT = 0.08;
export const SALAFIA_CURB_WIDTH = 1.4;
export const SALAFIA_ROAD_SURFACE_Y = 2.02;

export type SalafiaRoadType = 'street' | 'avenue' | 'highway';

export type SalafiaRawPoint =
	| readonly [number, number]
	| readonly [number, number, number]
	| { x: number; z: number; y?: number };

export interface SalafiaRoadEntry {
	id?: string;
	name?: string;
	type?: SalafiaRoadType;
	width?: number;
	curveRadius?: number;
	closed?: boolean;
	points: readonly SalafiaRawPoint[];
}

export interface SalafiaRoadsFile {
	mapScaleMeters?: number;
	version?: number;
	roads: readonly SalafiaRoadEntry[];
}

export interface ScaledSalafiaRoad {
	id: string;
	type: SalafiaRoadType;
	width: number;
	curveRadius: number;
	closed: boolean;
	points: { x: number; z: number }[];
}

export const SALAFIA_ROADS_RAW: SalafiaRoadsFile = {
	"mapScaleMeters": 1200,
	"roads": [
		{
			"id": "road_1",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -292.64,
					"y": 0.15,
					"z": 460.29
				},
				{
					"x": -293.41,
					"y": 0.15,
					"z": 81.7
				}
			]
		},
		{
			"id": "road_2",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -343.53,
					"y": 0.15,
					"z": 79.97
				},
				{
					"x": -343.86,
					"y": 0.15,
					"z": 363.27
				},
				{
					"x": -344.28,
					"y": 0.15,
					"z": 376.84
				},
				{
					"x": -189.52,
					"y": 0.15,
					"z": 378.61
				}
			],
			"curveRadius": 28
		},
		{
			"id": "road_3",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -244.9,
					"y": 0.15,
					"z": 474.02
				},
				{
					"x": -243.05,
					"y": 0.15,
					"z": 325.87
				}
			]
		},
		{
			"id": "road_4",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -244.5,
					"y": 0.15,
					"z": 185.66
				},
				{
					"x": -244.58,
					"y": 0.15,
					"z": 80.49
				}
			]
		},
		{
			"id": "road_5",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -19.17,
					"y": 0.15,
					"z": 244.02
				},
				{
					"x": -227.63,
					"y": 0.15,
					"z": -83.46
				}
			]
		},
		{
			"id": "road_6",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 73.48,
					"y": 0.15,
					"z": 188.12
				},
				{
					"x": -60.01,
					"y": 0.15,
					"z": -24.18
				}
			]
		},
		{
			"id": "road_7",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 132.84,
					"y": 0.15,
					"z": 178.12
				},
				{
					"x": 133.79,
					"y": 0.15,
					"z": 154.81
				},
				{
					"x": 111.59,
					"y": 0.17,
					"z": 119.21
				},
				{
					"x": -3.04,
					"y": 0.15,
					"z": -62.03
				},
				{
					"x": -228.74,
					"y": 0.15,
					"z": 76.24
				},
				{
					"x": -395.38,
					"y": 0.15,
					"z": 79.38
				}
			],
			"curveRadius": 28
		},
		{
			"id": "road_8",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -97.02,
					"y": 0.15,
					"z": 248.2
				},
				{
					"x": 159.93,
					"y": 24.94,
					"z": 89.77
				},
				{
					"x": 232.03,
					"y": 0.15,
					"z": 44.28
				},
				{
					"x": 257.55,
					"y": 0.15,
					"z": 43.22
				},
				{
					"x": 304.36,
					"y": 0.15,
					"z": 41.41
				}
			],
			"curveRadius": 28
		},
		{
			"id": "road_9",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -384.41,
					"y": 0.15,
					"z": 185.93
				},
				{
					"x": -207.66,
					"y": 0.15,
					"z": 184.1
				},
				{
					"x": -153.26,
					"y": 0.15,
					"z": 157.85
				},
				{
					"x": 212.38,
					"y": 0.6,
					"z": -69.58
				},
				{
					"x": 263.63,
					"y": 0.15,
					"z": -68.22
				}
			],
			"curveRadius": 28
		},
		{
			"id": "road_10",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -396.16,
					"y": 0.15,
					"z": 133.21
				},
				{
					"x": -231.4,
					"y": 0.15,
					"z": 134.2
				},
				{
					"x": -218,
					"y": 0.15,
					"z": 132.3
				},
				{
					"x": -180.57,
					"y": 0.15,
					"z": 111.82
				},
				{
					"x": 136.02,
					"y": 2.07,
					"z": -88
				},
				{
					"x": 193.82,
					"y": 4.5,
					"z": 5.49
				},
				{
					"x": 25.73,
					"y": 2.39,
					"z": 112.18
				},
				{
					"x": -123.73,
					"y": 0.15,
					"z": 203.07
				}
			],
			"curveRadius": 28
		},
		{
			"id": "road_11",
			"type": "avenue",
			"width": 12,
			"points": [
				{
					"x": -74.06,
					"y": 0.15,
					"z": 281.54
				},
				{
					"x": -280.61,
					"y": 0.15,
					"z": -43.35
				}
			]
		},
		{
			"id": "road_12",
			"type": "avenue",
			"width": 12,
			"points": [
				{
					"x": -185.24,
					"y": 0.15,
					"z": -120.67
				},
				{
					"x": 27.2,
					"y": 0.15,
					"z": 218.42
				}
			]
		},
		{
			"id": "road_13",
			"type": "avenue",
			"width": 12,
			"points": [
				{
					"x": -123.73,
					"y": 0.15,
					"z": 203.07
				},
				{
					"x": -151.72,
					"y": 0.15,
					"z": 225.61
				},
				{
					"x": -174.23,
					"y": 0.15,
					"z": 265.44
				},
				{
					"x": -189.12,
					"y": 0.15,
					"z": 325.1
				},
				{
					"x": -189.52,
					"y": 0.15,
					"z": 378.61
				},
				{
					"x": -188.42,
					"y": 0.15,
					"z": 481.6
				}
			],
			"curveRadius": 10
		},
		{
			"id": "road_14",
			"type": "avenue",
			"width": 12,
			"points": [
				{
					"x": -74.06,
					"y": 0.15,
					"z": 281.54
				},
				{
					"x": -95.92,
					"y": 0.15,
					"z": 301.43
				},
				{
					"x": -112.84,
					"y": 0.15,
					"z": 338.84
				},
				{
					"x": -113.58,
					"y": 0.15,
					"z": 393.09
				},
				{
					"x": -111.7,
					"y": 0.15,
					"z": 481.09
				},
				{
					"x": -188.42,
					"y": 0.15,
					"z": 481.6
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_15",
			"type": "avenue",
			"width": 12,
			"points": [
				{
					"x": -188.42,
					"y": 0.15,
					"z": 481.6
				},
				{
					"x": -244.9,
					"y": 0.15,
					"z": 474.02
				},
				{
					"x": -292.64,
					"y": 0.15,
					"z": 460.29
				},
				{
					"x": -344.26,
					"y": 0.15,
					"z": 438.85
				},
				{
					"x": -378.14,
					"y": 0.15,
					"z": 399.43
				},
				{
					"x": -389.74,
					"y": 0.15,
					"z": 369.49
				},
				{
					"x": -391.48,
					"y": 0.15,
					"z": 328
				},
				{
					"x": -384.41,
					"y": 0.15,
					"z": 185.93
				},
				{
					"x": -394.11,
					"y": 0.15,
					"z": 133.22
				},
				{
					"x": -450.92,
					"y": 0.15,
					"z": 90.4
				},
				{
					"x": -465.51,
					"y": 0.15,
					"z": 46.93
				},
				{
					"x": -464.9,
					"y": 0.15,
					"z": -5.21
				},
				{
					"x": -438.3,
					"y": 0.15,
					"z": -41.91
				},
				{
					"x": -395.08,
					"y": 0.15,
					"z": -43
				},
				{
					"x": -334.8,
					"y": 0.15,
					"z": -31.46
				},
				{
					"x": -280.61,
					"y": 0.15,
					"z": -43.35
				},
				{
					"x": -227.63,
					"y": 0.15,
					"z": -83.46
				},
				{
					"x": -185.24,
					"y": 0.15,
					"z": -120.67
				},
				{
					"x": -134.64,
					"y": 0.15,
					"z": -228.9
				},
				{
					"x": -92.66,
					"y": 0.15,
					"z": -294.38
				},
				{
					"x": -77.91,
					"y": 0.15,
					"z": -353.41
				},
				{
					"x": -49.82,
					"y": 0.15,
					"z": -378.27
				},
				{
					"x": 1.41,
					"y": 0.15,
					"z": -381.02
				},
				{
					"x": 75.51,
					"y": 0.15,
					"z": -377.84
				},
				{
					"x": 123.52,
					"y": 0.15,
					"z": -372.86
				},
				{
					"x": 175.78,
					"y": 0.15,
					"z": -326.63
				},
				{
					"x": 232.81,
					"y": 0.15,
					"z": -294.02
				},
				{
					"x": 317.93,
					"y": 0.15,
					"z": -292.83
				},
				{
					"x": 396.03,
					"y": 0.15,
					"z": -310.61
				},
				{
					"x": 430.04,
					"y": 0.15,
					"z": -282.63
				},
				{
					"x": 440.67,
					"y": 0.15,
					"z": -223.23
				},
				{
					"x": 427.71,
					"y": 0.15,
					"z": -172.97
				},
				{
					"x": 367.59,
					"y": 0.15,
					"z": -113.75
				},
				{
					"x": 345.53,
					"y": 0.15,
					"z": -82.47
				},
				{
					"x": 337.15,
					"y": 0.15,
					"z": -17.95
				},
				{
					"x": 358.42,
					"y": 0.15,
					"z": 55.7
				},
				{
					"x": 395.67,
					"y": 0.15,
					"z": 93.65
				},
				{
					"x": 433.71,
					"y": 0.15,
					"z": 122.53
				},
				{
					"x": 467.33,
					"y": 0.15,
					"z": 164.85
				},
				{
					"x": 471.42,
					"y": 0.15,
					"z": 205.45
				},
				{
					"x": 441.17,
					"y": 0.15,
					"z": 272.27
				},
				{
					"x": 427.93,
					"y": 0.15,
					"z": 309.99
				},
				{
					"x": 413.66,
					"y": 0.15,
					"z": 350.56
				},
				{
					"x": 401.8,
					"y": 0.15,
					"z": 382.17
				},
				{
					"x": 331.32,
					"y": 0.15,
					"z": 366.13
				},
				{
					"x": 305.99,
					"y": 0.15,
					"z": 294.82
				},
				{
					"x": 286.17,
					"y": 0.15,
					"z": 246.3
				},
				{
					"x": 260.89,
					"y": 0.15,
					"z": 223.25
				},
				{
					"x": 209.06,
					"y": 0.15,
					"z": 184.57
				},
				{
					"x": 133,
					"y": 0.15,
					"z": 174.14
				},
				{
					"x": 73.48,
					"y": 0.15,
					"z": 188.12
				},
				{
					"x": 25.59,
					"y": 0.15,
					"z": 215.85
				},
				{
					"x": -19.17,
					"y": 0.15,
					"z": 244.02
				},
				{
					"x": -74.06,
					"y": 0.15,
					"z": 281.54
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_16",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 413.66,
					"y": 0.15,
					"z": 350.56
				},
				{
					"x": 368.7,
					"y": 0.15,
					"z": 334.35
				},
				{
					"x": 345.2,
					"y": 0.15,
					"z": 280.1
				},
				{
					"x": 318.2,
					"y": 0.15,
					"z": 229.8
				},
				{
					"x": 286.17,
					"y": 0.15,
					"z": 246.3
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_17",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 318.2,
					"y": 0.15,
					"z": 229.8
				},
				{
					"x": 360.33,
					"y": 0.15,
					"z": 120.09
				},
				{
					"x": 395.67,
					"y": 0.15,
					"z": 93.65
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_18",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 433.71,
					"y": 0.15,
					"z": 122.53
				},
				{
					"x": 387.5,
					"y": 0.15,
					"z": 174.66
				},
				{
					"x": 345.2,
					"y": 0.15,
					"z": 280.1
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_19",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 441.17,
					"y": 0.15,
					"z": 272.27
				},
				{
					"x": 361.01,
					"y": 0.15,
					"z": 241.44
				}
			]
		},
		{
			"id": "road_20",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 387.5,
					"y": 0.15,
					"z": 174.66
				},
				{
					"x": 429.28,
					"y": 0.15,
					"z": 191.49
				},
				{
					"x": 401.31,
					"y": 0.15,
					"z": 256.94
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_21",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 426.5,
					"y": 0.15,
					"z": 314.05
				},
				{
					"x": 345.37,
					"y": 0.15,
					"z": 281.69
				}
			]
		},
		{
			"id": "road_22",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 401.31,
					"y": 0.15,
					"z": 256.94
				},
				{
					"x": 384.02,
					"y": 0.15,
					"z": 297.11
				}
			]
		},
		{
			"id": "road_23",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 75.51,
					"y": 0.15,
					"z": -377.84
				},
				{
					"x": 72.08,
					"y": 0,
					"z": -180.58
				},
				{
					"x": 266.19,
					"y": 0,
					"z": -181.35
				},
				{
					"x": 266.19,
					"y": 0,
					"z": -181.35
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_24",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 175.78,
					"y": 0.15,
					"z": -326.63
				},
				{
					"x": 154.96,
					"y": 0,
					"z": -307.85
				},
				{
					"x": 154.72,
					"y": 0,
					"z": -265.4
				},
				{
					"x": 153.77,
					"y": 0,
					"z": -181.15
				}
			],
			"curveRadius": 34
		},
		{
			"id": "road_25",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 73.82,
					"y": 0.08,
					"z": -280.69
				},
				{
					"x": 154.81,
					"y": 0,
					"z": -280.35
				},
				{
					"x": 209.71,
					"y": 0,
					"z": -281.01
				},
				{
					"x": 210.57,
					"y": 0,
					"z": -234.84
				},
				{
					"x": 208.87,
					"y": 0,
					"z": -181.12
				}
			],
			"curveRadius": 34
		},
		{
			"id": "road_26",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 154.37,
					"y": 0,
					"z": -234.17
				},
				{
					"x": 210.57,
					"y": 0,
					"z": -234.84
				},
				{
					"x": 265.56,
					"y": 0.07,
					"z": -233.94
				}
			],
			"curveRadius": 34
		},
		{
			"id": "road_27",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 264.85,
					"y": 0.15,
					"z": -293.57
				},
				{
					"x": 257.55,
					"y": 0.15,
					"z": 43.22
				}
			]
		},
		{
			"id": "road_28",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 208.87,
					"y": 0,
					"z": -181.12
				},
				{
					"x": 212.38,
					"y": 0.6,
					"z": -69.58
				}
			]
		},
		{
			"id": "road_29",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 153.77,
					"y": 0,
					"z": -181.15
				},
				{
					"x": 152.4,
					"y": 0,
					"z": -125.61
				},
				{
					"x": 261.23,
					"y": 0.15,
					"z": -126.72
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_30",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 367.59,
					"y": 0.15,
					"z": -113.75
				},
				{
					"x": 295.19,
					"y": 0,
					"z": -177.78
				},
				{
					"x": 266.19,
					"y": 0,
					"z": -181.35
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_31",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 315.83,
					"y": 0.15,
					"z": -294.77
				},
				{
					"x": 315.07,
					"y": 0,
					"z": -208.21
				},
				{
					"x": 295.19,
					"y": 0,
					"z": -177.78
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_32",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 265.56,
					"y": 0.07,
					"z": -233.94
				},
				{
					"x": 315.28,
					"y": 0.04,
					"z": -233.01
				}
			]
		},
		{
			"id": "road_33",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 333.98,
					"y": 0.08,
					"z": -143.47
				},
				{
					"x": 297.98,
					"y": 0,
					"z": -99.72
				},
				{
					"x": 296.56,
					"y": 0,
					"z": -18.02
				},
				{
					"x": 304.36,
					"y": 0.15,
					"z": 41.41
				},
				{
					"x": 323.76,
					"y": 0,
					"z": 80.32
				},
				{
					"x": 360.33,
					"y": 0.15,
					"z": 120.09
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_34",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 358.42,
					"y": 0.15,
					"z": 55.7
				},
				{
					"x": 323.76,
					"y": 0,
					"z": 80.32
				},
				{
					"x": 260.89,
					"y": 0.15,
					"z": 223.25
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_35",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 209.06,
					"y": 0.15,
					"z": 184.57
				},
				{
					"x": 257.55,
					"y": 0.15,
					"z": 43.22
				}
			]
		},
		{
			"id": "road_36",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 371.41,
					"y": 0.15,
					"z": 214.76
				},
				{
					"x": 185.09,
					"y": 0,
					"z": 134.89
				},
				{
					"x": 159.93,
					"y": 24.94,
					"z": 89.77
				},
				{
					"x": 71.85,
					"y": 1.68,
					"z": -47.5
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_37",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -92.66,
					"y": 0.15,
					"z": -294.38
				},
				{
					"x": -46.53,
					"y": 0,
					"z": -269.91
				},
				{
					"x": -86.43,
					"y": 0,
					"z": -208.37
				},
				{
					"x": -131.88,
					"y": 0.15,
					"z": -231.47
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_38",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -395.08,
					"y": 0.15,
					"z": -43
				},
				{
					"x": -394.11,
					"y": 0.15,
					"z": 133.22
				}
			]
		},
		{
			"id": "road_39",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -391.48,
					"y": 0.15,
					"z": 328
				},
				{
					"x": -189.12,
					"y": 0.15,
					"z": 325.1
				}
			]
		},
		{
			"id": "road_40",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -174.23,
					"y": 0.15,
					"z": 265.44
				},
				{
					"x": -95.92,
					"y": 0.15,
					"z": 301.43
				}
			]
		},
		{
			"id": "road_41",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -112.84,
					"y": 0.15,
					"z": 338.84
				},
				{
					"x": -147.35,
					"y": 0,
					"z": 324.52
				},
				{
					"x": -189.12,
					"y": 0.15,
					"z": 325.1
				}
			],
			"curveRadius": 90
		},
		{
			"id": "road_42",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 296.56,
					"y": 0,
					"z": -18.02
				},
				{
					"x": 337.15,
					"y": 0.15,
					"z": -17.95
				}
			]
		},
		{
			"id": "road_43",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 387.5,
					"y": 0.15,
					"z": 174.66
				},
				{
					"x": 297.76,
					"y": 0.06,
					"z": 139.43
				}
			]
		},
		{
			"id": "road_44",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": 305.99,
					"y": 0.15,
					"z": 294.82
				},
				{
					"x": 345.37,
					"y": 0.15,
					"z": 281.69
				}
			]
		},
		{
			"id": "road_45",
			"type": "street",
			"width": 8,
			"points": [
				{
					"x": -293.06,
					"y": 0.15,
					"z": 254.52
				},
				{
					"x": -387.84,
					"y": 0.15,
					"z": 254.91
				}
			]
		}
	]
};

function normalizeRawPoint(p: SalafiaRawPoint): { x: number; z: number } {
	if (Array.isArray(p)) {
		const x = Number(p[0]);
		const z = p.length >= 3 ? Number(p[2]) : Number(p[1]);
		return { x, z };
	}
	return { x: Number((p as { x: number; z: number }).x), z: Number((p as { x: number; z: number }).z) };
}

/**
 * Normalize, deduplicate, and scale every road point (x * 3, z * 3) to align 100%
 * with the 3600 x 3600 unit island, assigning 14u width to streets and 20u to avenues.
 */
export function scaleSalafiaRoads(
	input: SalafiaRoadsFile | readonly SalafiaRoadEntry[],
	scale: number = SALAFIA_ROAD_SCALE
): ScaledSalafiaRoad[] {
	const rawList = Array.isArray(input) ? input : (input as SalafiaRoadsFile)?.roads ?? [];
	const result: ScaledSalafiaRoad[] = [];

	for (let i = 0; i < rawList.length; i += 1) {
		const r = rawList[i];
		if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;

		const type: SalafiaRoadType =
			r.type === 'avenue' || r.type === 'highway' ? r.type : 'street';
		const width =
			type === 'avenue' || type === 'highway'
				? SALAFIA_AVENUE_WIDTH
				: r.width && r.width >= 15
					? SALAFIA_AVENUE_WIDTH
					: SALAFIA_STREET_WIDTH;

		const pts: { x: number; z: number }[] = [];
		for (let k = 0; k < r.points.length; k += 1) {
			const np = normalizeRawPoint(r.points[k]);
			if (!Number.isFinite(np.x) || !Number.isFinite(np.z)) continue;
			const sx = Math.round(np.x * scale * 100) / 100;
			const sz = Math.round(np.z * scale * 100) / 100;
			// Deduplicate consecutive identical points (prevents zero-tangent NaNs in CatmullRomCurve3)
			if (pts.length > 0 && Math.hypot(sx - pts[pts.length - 1].x, sz - pts[pts.length - 1].z) < 0.1) {
				continue;
			}
			pts.push({ x: sx, z: sz });
		}
		if (pts.length < 2) continue;

		result.push({
			id: r.id || r.name || `salafia_road_${i}`,
			type,
			width,
			curveRadius: r.curveRadius ? r.curveRadius * scale : 0,
			closed: !!r.closed,
			points: pts,
		});
	}

	return result;
}
