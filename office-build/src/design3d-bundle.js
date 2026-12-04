import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
// Smooth, organic shapes for the AI: blended blobs, surfaces from formulas, lofts and smooth normals.
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js';
import { LoftGeometry } from 'three/examples/jsm/geometries/LoftGeometry.js';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// Real glow around bright parts (scene.glow).
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
// Soft contact shadows in the viewport.
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
// Photo render (path tracing) and boolean cuts.
import { WebGLPathTracer } from 'three-gpu-pathtracer';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';

window.relayThreeStudio = {
  THREE,
  OrbitControls,
  RoomEnvironment,
  RoundedBoxGeometry,
  GLTFExporter,
  STLExporter,
  OBJExporter,
  GLTFLoader,
  STLLoader,
  OBJLoader,
  MarchingCubes,
  ParametricGeometry,
  LoftGeometry,
  ConvexGeometry,
  mergeVertices,
  toCreasedNormals,
  EffectComposer,
  RenderPass,
  UnrealBloomPass,
  OutputPass,
  GTAOPass,
  WebGLPathTracer,
  Brush,
  Evaluator,
  CSG: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION },
};
