import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { WEBIFC_PROJECTS } from '../data/projects';
import { GalleryCameraFrame } from './CurvedGallery';

interface BoneRestData {
  bone: THREE.Object3D;
  restLocalQuat: THREE.Quaternion;
  restWorldQuat: THREE.Quaternion;
  restWorldInvQuat: THREE.Quaternion;
  restPos: THREE.Vector3;
}

const TRI_MODEL_URL =
  'assets/models/tripo_rigging_a60abd2c-6378-4909-8c71-20465ecef32b_meshopt.glb';

const _pos = new THREE.Vector3();
const _nextPos = new THREE.Vector3();
const _lookDir = new THREE.Vector3();
const _negLookDir = new THREE.Vector3();
const _zero = new THREE.Vector3(0, 0, 0);
const _targetQuat = new THREE.Quaternion();
const _rotMat = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _modelRot = new THREE.Quaternion();
const _localDelta = new THREE.Quaternion();
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _footWorld = new THREE.Vector3();
const _sideVec = new THREE.Vector3();

export const MAX_STEP_IMPULSES = 10;

interface JointPose {
  rx: number;
  ry: number;
  rz: number;
}

function emptyPose(): JointPose {
  return { rx: 0, ry: 0, rz: 0 };
}

function normalizeBoneKey(name: string): string {
  return name.replace(/[:_]/g, '').toLowerCase();
}

export class CharacterController {
  readonly root = new THREE.Group();
  readonly stepImpulses: THREE.Vector4[] = Array.from(
    { length: MAX_STEP_IMPULSES },
    () => new THREE.Vector4(0, 0, -999, 0),
  );
  private stepCursor = 0;
  private model: THREE.Object3D | null = null;
  private bones = new Map<string, BoneRestData>();

  private introWalkPath: THREE.CatmullRomCurve3;
  private galleryWalkPath: THREE.CatmullRomCurve3;
  private galleryPanelLookPath: THREE.CatmullRomCurve3 | null = null;
  private currentPos = new THREE.Vector3(-1.4, 0, 1.8);
  private currentGazeTarget = new THREE.Vector3(-5.0, 2.2, -11.5);
  private forwardDir = new THREE.Vector3(-0.25, 0, -0.97).normalize();
  private currentWalkWeight = 0.0;
  private currentThinkWeight = 0.25;
  private currentReactWeight = 0.0;
  private lastScrollProgress = 0;
  private walkHoldTimer = 0;
  private walkPhase = 0;
  private prevStepCos = 1;
  private wasWalking = false;
  private dwellTime = 0;

  // Canonical Mixamo joint keys (colon-free to match Three.js GLTFLoader PropertyBinding.sanitizeNodeName)
  private activeJointNames = [
    'mixamorigHips',
    'mixamorigSpine',
    'mixamorigSpine1',
    'mixamorigSpine2',
    'mixamorigNeck',
    'mixamorigHead',
    'mixamorigLeftShoulder',
    'mixamorigLeftArm',
    'mixamorigLeftForeArm',
    'mixamorigLeftHand',
    'mixamorigLeftHandIndex1',
    'mixamorigLeftHandIndex2',
    'mixamorigLeftHandMiddle1',
    'mixamorigLeftHandMiddle2',
    'mixamorigLeftHandRing1',
    'mixamorigLeftHandPinky1',
    'mixamorigRightShoulder',
    'mixamorigRightArm',
    'mixamorigRightForeArm',
    'mixamorigRightHand',
    'mixamorigRightHandIndex1',
    'mixamorigRightHandIndex2',
    'mixamorigRightHandMiddle1',
    'mixamorigRightHandMiddle2',
    'mixamorigRightHandRing1',
    'mixamorigRightHandRing2',
    'mixamorigRightHandPinky1',
    'mixamorigRightHandPinky2',
    'mixamorigRightHandThumb1',
    'mixamorigRightHandThumb2',
    'mixamorigLeftUpLeg',
    'mixamorigLeftLeg',
    'mixamorigLeftFoot',
    'mixamorigLeftToeBase',
    'mixamorigRightUpLeg',
    'mixamorigRightLeg',
    'mixamorigRightFoot',
    'mixamorigRightToeBase',
  ] as const;

  private walkPoseMap = new Map<string, JointPose>();
  private thinkPoseMap = new Map<string, JointPose>();
  private reactPoseMap = new Map<string, JointPose>();
  private microPoseMap = new Map<string, JointPose>();
  private finalPoseMap = new Map<string, JointPose>();

  constructor() {
    this.root.position.copy(this.currentPos);

    for (const name of this.activeJointNames) {
      this.walkPoseMap.set(name, emptyPose());
      this.thinkPoseMap.set(name, emptyPose());
      this.reactPoseMap.set(name, emptyPose());
      this.microPoseMap.set(name, emptyPose());
      this.finalPoseMap.set(name, emptyPose());
    }

    // Intro path (scroll 0 -> 0.54): slow approach from center stage toward first website card
    this.introWalkPath = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-1.4, 0, 1.8),
        new THREE.Vector3(-2.8, 0, 1.0),
        new THREE.Vector3(-4.5, 0, 0.4),
        new THREE.Vector3(-6.2, 0, 0.8),
      ],
      false,
      'catmullrom',
      0.5,
    );

    // Gallery path (scroll 0.54 -> 1.0): inner arc parallel to the 13 curved website cards
    this.galleryWalkPath = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-6.2, 0, 0.8),
        new THREE.Vector3(-6.0, 0, -2.2),
        new THREE.Vector3(-5.3, 0, -4.1),
        new THREE.Vector3(-3.3, 0, -5.7),
        new THREE.Vector3(-0.4, 0, -7.0),
        new THREE.Vector3(1.1, 0, -7.0),
        new THREE.Vector3(3.8, 0, -5.7),
      ],
      false,
      'catmullrom',
      0.5,
    );
  }

  setGalleryFrames(frames: GalleryCameraFrame[], isPortraitOrMobile: boolean) {
    if (frames.length < 2) return;

    const charDist = isPortraitOrMobile ? 4.25 : 3.55;
    const charSide = isPortraitOrMobile ? -0.62 : -1.65;

    const charPts = frames.map((f) =>
      f.panelCenter
        .clone()
        .addScaledVector(f.inwardNormal, charDist)
        .addScaledVector(f.tangent, charSide)
        .setY(0),
    );
    const lookPts = frames.map((f) => f.panelCenter.clone());

    this.galleryWalkPath = new THREE.CatmullRomCurve3(charPts, false, 'catmullrom', 0.5);
    this.galleryPanelLookPath = new THREE.CatmullRomCurve3(lookPts, false, 'catmullrom', 0.5);

    const firstChar = charPts[0];
    this.introWalkPath = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-1.4, 0, 1.8),
        new THREE.Vector3(-2.7, 0, 1.25),
        new THREE.Vector3(-4.2, 0, 1.65).lerp(firstChar, 0.35).setY(0),
        firstChar.clone(),
      ],
      false,
      'catmullrom',
      0.5,
    );
  }

  async load(): Promise<void> {
    await MeshoptDecoder.ready;

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.load(TRI_MODEL_URL, resolve, undefined, reject);
    });

    const model = gltf.scene;

    // Tripo rig faces +X with Left on -Z and Right on +Z; rotate -PI/2 around Y so it faces +Z
    model.rotation.y = -Math.PI / 2;
    model.updateMatrixWorld(true);

    // Normalize standing height to 1.76 m so character matches gallery & follow-camera scale
    _box.setFromObject(model);
    _box.getSize(_size);
    const rawHeight = Math.max(0.01, _size.y);
    const targetHeight = 1.76;
    model.scale.setScalar(targetHeight / rawHeight);
    model.updateMatrixWorld(true);

    // Ground flush on y = 0 water plane
    _box.setFromObject(model);
    if (Number.isFinite(_box.min.y)) {
      model.position.y -= _box.min.y;
    }
    model.updateMatrixWorld(true);

    // Index all bones/nodes robustly regardless of GLTFLoader colon sanitization
    const lookupByNormalizedName = new Map<string, THREE.Object3D>();
    model.traverse((obj) => {
      if (obj.name) {
        lookupByNormalizedName.set(normalizeBoneKey(obj.name), obj);
      }

      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;

        const applyMatDefaults = (m: THREE.Material) => {
          const std = m as THREE.MeshStandardMaterial;
          if ('envMapIntensity' in std) {
            std.envMapIntensity = 0.88;
          }
        };
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach(applyMatDefaults);
        } else if (mesh.material) {
          applyMatDefaults(mesh.material);
        }
      }

      const skinned = obj as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh && skinned.skeleton) {
        for (const b of skinned.skeleton.bones) {
          if (b.name) {
            lookupByNormalizedName.set(normalizeBoneKey(b.name), b);
          }
        }
      }
    });

    // Capture rest local + Tripo-model-space world quaternions for anatomical retargeting
    const modelInvWorldQuat = new THREE.Quaternion();
    model.getWorldQuaternion(modelInvWorldQuat).invert();

    this.bones.clear();
    for (const name of this.activeJointNames) {
      const bone = lookupByNormalizedName.get(normalizeBoneKey(name)) ?? model.getObjectByName(name);
      if (!bone) continue;

      const worldQ = new THREE.Quaternion();
      bone.getWorldQuaternion(worldQ);
      worldQ.premultiply(modelInvWorldQuat);

      this.bones.set(name, {
        bone,
        restLocalQuat: bone.quaternion.clone(),
        restWorldQuat: worldQ.clone(),
        restWorldInvQuat: worldQ.clone().invert(),
        restPos: bone.position.clone(),
      });
    }

    if (this.bones.size === 0) {
      console.warn('No rig bones matched on Tripo character model.');
    }

    this.model = model;
    this.root.add(model);

    // Initialize clean initial facing toward gallery wall before first frame
    _lookDir.copy(this.currentGazeTarget).sub(this.root.position);
    _lookDir.y = 0;
    if (_lookDir.lengthSq() > 0.0001) {
      _lookDir.normalize();
      _negLookDir.copy(_lookDir).negate();
      _rotMat.lookAt(_zero, _negLookDir, _up);
      this.root.quaternion.setFromRotationMatrix(_rotMat);
    }
  }

  private sampleWalkPosition(scrollProgress: number, out: THREE.Vector3) {
    if (scrollProgress <= 0.54) {
      const t = THREE.MathUtils.clamp(scrollProgress / 0.54, 0, 1);
      this.introWalkPath.getPointAt(t, out);
    } else {
      const t = THREE.MathUtils.clamp((scrollProgress - 0.54) / 0.45, 0, 1);
      this.galleryWalkPath.getPoint(t, out);
    }
  }

  private sampleWalkTangent(scrollProgress: number, out: THREE.Vector3) {
    if (scrollProgress <= 0.54) {
      const t = THREE.MathUtils.clamp(scrollProgress / 0.54, 0, 1);
      this.introWalkPath.getTangentAt(t, out);
    } else {
      const t = THREE.MathUtils.clamp((scrollProgress - 0.54) / 0.45, 0, 1);
      this.galleryWalkPath.getTangent(t, out);
    }
    out.y = 0;
    if (out.lengthSq() > 0.0001) out.normalize();
  }

  private clearPoseMap(map: Map<string, JointPose>) {
    map.forEach((p) => {
      p.rx = 0;
      p.ry = 0;
      p.rz = 0;
    });
  }

  private setJoint(map: Map<string, JointPose>, name: string, rx: number, ry: number, rz: number) {
    const p = map.get(name);
    if (!p) return;
    p.rx = rx;
    p.ry = ry;
    p.rz = rz;
  }

  /**
   * Slow, composed, narrow businessman two-step walk in Tripo's native (+X forward, +Y up, +Z right) axes:
   * - rx: LeftUpLeg -0.11 / RightUpLeg +0.11 closes Tripo's splayed A-stance so legs stay neatly aligned
   * - ry: +/-0.22 on ankles turns toes cleanly straight ahead
   * - rz: gentle +/-0.21 stride (~12 deg), soft knee clearance, smooth heel-toe roll, narrow arms close to sides
   */
  private computeWalkPose(phase: number) {
    this.clearPoseMap(this.walkPoseMap);

    const s = Math.sin(phase);
    const c = Math.cos(phase);
    const doubleWave = Math.cos(phase * 2);

    const leftLegSwing = s * 0.28;
    const rightLegSwing = -s * 0.28;
    const leftKnee = -0.09 - Math.max(0, c * 0.44 + 0.10);
    const rightKnee = -0.09 - Math.max(0, -c * 0.44 + 0.10);

    this.setJoint(this.walkPoseMap, 'mixamorigHips', s * 0.024, -s * 0.055, -0.02 + doubleWave * 0.016);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftUpLeg', -0.11, 0, leftLegSwing);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftLeg', 0, 0, leftKnee);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftFoot', 0.11, -0.22, c * 0.19 - 0.03);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftToeBase', 0, 0, Math.max(0, -s * 0.2));

    this.setJoint(this.walkPoseMap, 'mixamorigRightUpLeg', 0.11, 0, rightLegSwing);
    this.setJoint(this.walkPoseMap, 'mixamorigRightLeg', 0, 0, rightKnee);
    this.setJoint(this.walkPoseMap, 'mixamorigRightFoot', -0.11, 0.22, -c * 0.19 - 0.03);
    this.setJoint(this.walkPoseMap, 'mixamorigRightToeBase', 0, 0, Math.max(0, s * 0.2));

    // Upright executive posture with gentle counter-rotation
    this.setJoint(this.walkPoseMap, 'mixamorigSpine', -s * 0.011, s * 0.04, 0.02);
    this.setJoint(this.walkPoseMap, 'mixamorigSpine1', 0, s * 0.045, 0.012);
    this.setJoint(this.walkPoseMap, 'mixamorigSpine2', 0, s * 0.052, 0);
    this.setJoint(this.walkPoseMap, 'mixamorigNeck', 0, -s * 0.036, -0.012);
    this.setJoint(this.walkPoseMap, 'mixamorigHead', 0, -s * 0.036, -0.012);

    // Narrow, brisk businessman arm swing close to the tailored suit
    this.setJoint(this.walkPoseMap, 'mixamorigLeftShoulder', 0, s * 0.045, 0.018);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftArm', -0.16, 0, -s * 0.23 + 0.02);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftForeArm', 0, 0, 0.28 + Math.max(0, -s) * 0.18);
    this.setJoint(this.walkPoseMap, 'mixamorigLeftHand', 0, 0, 0.05);

    this.setJoint(this.walkPoseMap, 'mixamorigRightShoulder', 0, -s * 0.045, 0.018);
    this.setJoint(this.walkPoseMap, 'mixamorigRightArm', 0.16, 0, s * 0.23 + 0.02);
    this.setJoint(this.walkPoseMap, 'mixamorigRightForeArm', 0, 0, 0.28 + Math.max(0, s) * 0.18);
    this.setJoint(this.walkPoseMap, 'mixamorigRightHand', 0, 0, 0.05);
  }

  /**
   * Thinking pose: closed businessman leg stance, hand lifted cleanly to chin,
   * supporting left arm across waist, thoughtful head tilt scanning the website panel.
   */
  private computeThinkPose(elapsed: number, dwell: number) {
    this.clearPoseMap(this.thinkPoseMap);

    const scanYaw = Math.sin(dwell * 0.6) * 0.14;
    const chinStroke = Math.sin(elapsed * 1.45) * 0.042;
    const nod = Math.sin(dwell * 0.9) * 0.042;

    this.setJoint(this.thinkPoseMap, 'mixamorigHips', 0.02, -0.05, -0.015);
    this.setJoint(this.thinkPoseMap, 'mixamorigLeftUpLeg', -0.11, 0, 0.05);
    this.setJoint(this.thinkPoseMap, 'mixamorigLeftLeg', 0, 0, -0.09);
    this.setJoint(this.thinkPoseMap, 'mixamorigLeftFoot', 0.11, -0.22, 0.04);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightUpLeg', 0.11, 0, -0.02);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightLeg', 0, 0, -0.03);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightFoot', -0.11, 0.22, 0.03);

    this.setJoint(this.thinkPoseMap, 'mixamorigSpine', -0.02, 0.03, 0.035);
    this.setJoint(this.thinkPoseMap, 'mixamorigSpine1', -0.015, 0.03, 0.025);
    this.setJoint(this.thinkPoseMap, 'mixamorigSpine2', 0, 0.025, 0.02);
    this.setJoint(this.thinkPoseMap, 'mixamorigNeck', 0.05, scanYaw * 0.45, 0.055 + nod * 0.4);
    this.setJoint(this.thinkPoseMap, 'mixamorigHead', 0.09, scanYaw * 0.65, 0.08 + nod);

    this.setJoint(this.thinkPoseMap, 'mixamorigRightShoulder', 0, 0.15, 0.12);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightArm', 0.19, 0.22, 0.72 + chinStroke * 0.35);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightForeArm', 0.38, 0.16, 1.62 + chinStroke);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHand', -0.18, 0.12, 0.22);

    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandIndex1', 0.22, 0, 0.18);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandIndex2', 0.25, 0, 0.22);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandMiddle1', 0.32, 0, 0.28);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandMiddle2', 0.38, 0, 0.32);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandRing1', 0.45, 0, 0.35);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandPinky1', 0.5, 0, 0.38);
    this.setJoint(this.thinkPoseMap, 'mixamorigRightHandThumb1', 0, 0.18, 0.22);

    this.setJoint(this.thinkPoseMap, 'mixamorigLeftShoulder', 0, -0.12, 0.06);
    this.setJoint(this.thinkPoseMap, 'mixamorigLeftArm', -0.24, -0.68, 0.48);
    this.setJoint(this.thinkPoseMap, 'mixamorigLeftForeArm', -0.32, -0.58, 1.24);
    this.setJoint(this.thinkPoseMap, 'mixamorigLeftHand', 0.12, -0.1, 0.15);
  }

  /**
   * Reacting pose: warm approving head nod, lifted chest, and expressive thumbs-up gesture
   * with closed stance and right hand held cleanly toward the card.
   */
  private computeReactPose(elapsed: number, dwell: number) {
    this.clearPoseMap(this.reactPoseMap);

    const nod = 0.08 + Math.max(0, Math.sin(dwell * 2.4)) * 0.09;
    const bounce = Math.sin(elapsed * 2.8) * 0.04;

    this.setJoint(this.reactPoseMap, 'mixamorigHips', -0.02, 0.04, -0.015);
    this.setJoint(this.reactPoseMap, 'mixamorigLeftUpLeg', -0.11, 0, 0.02);
    this.setJoint(this.reactPoseMap, 'mixamorigLeftFoot', 0.11, -0.22, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightUpLeg', 0.11, 0, -0.02);
    this.setJoint(this.reactPoseMap, 'mixamorigRightFoot', -0.11, 0.22, 0);

    this.setJoint(this.reactPoseMap, 'mixamorigSpine', 0.02, -0.04, -0.02);
    this.setJoint(this.reactPoseMap, 'mixamorigSpine1', 0.02, -0.04, -0.02);
    this.setJoint(this.reactPoseMap, 'mixamorigSpine2', 0, -0.05, -0.03);
    this.setJoint(this.reactPoseMap, 'mixamorigNeck', -0.04, -0.04, nod * 0.45);
    this.setJoint(this.reactPoseMap, 'mixamorigHead', -0.06, -0.06, nod);

    this.setJoint(this.reactPoseMap, 'mixamorigRightShoulder', 0, 0.08, 0.08);
    this.setJoint(this.reactPoseMap, 'mixamorigRightArm', 0.05, 0.12, 0.58 + bounce * 0.4);
    this.setJoint(this.reactPoseMap, 'mixamorigRightForeArm', -0.15, 0.08, 1.18 + bounce);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHand', 0.85, 0, 0.04);

    this.setJoint(this.reactPoseMap, 'mixamorigRightHandThumb1', 0, 0, 0.58);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandThumb2', 0, 0, 0.28);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandIndex1', 0, 1.15, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandIndex2', 0, 1.35, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandMiddle1', 0, 1.2, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandMiddle2', 0, 1.35, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandRing1', 0, 1.2, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandRing2', 0, 1.35, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandPinky1', 0, 1.18, 0);
    this.setJoint(this.reactPoseMap, 'mixamorigRightHandPinky2', 0, 1.3, 0);

    this.setJoint(this.reactPoseMap, 'mixamorigLeftShoulder', 0, 0, 0.03);
    this.setJoint(this.reactPoseMap, 'mixamorigLeftArm', -0.16, -0.08, 0.14);
    this.setJoint(this.reactPoseMap, 'mixamorigLeftForeArm', 0, 0, 0.38);
    this.setJoint(this.reactPoseMap, 'mixamorigLeftHand', -0.12, 0, 0.06);
  }

  /**
   * Subtle always-on micro-animations: breathing, looking gently across the cards,
   * composed closed-stance weight sway, and relaxed hand/finger motion.
   */
  private computeMicroPose(elapsed: number, walkWeight: number) {
    this.clearPoseMap(this.microPoseMap);

    const idleScale = 1 - walkWeight * 0.78;
    const breath = Math.sin(elapsed * 1.65);
    const sway = Math.sin(elapsed * 0.58);
    const lookAround = Math.sin(elapsed * 0.47) * 0.14 + Math.sin(elapsed * 1.13) * 0.04;
    const lookPitch = Math.sin(elapsed * 0.71) * 0.04;
    const handFloat = Math.sin(elapsed * 1.2);
    const fingerRipple = Math.sin(elapsed * 1.8);

    this.setJoint(this.microPoseMap, 'mixamorigHips', sway * 0.018 * idleScale, sway * 0.03 * idleScale, 0);
    this.setJoint(this.microPoseMap, 'mixamorigSpine', -sway * 0.01 * idleScale, 0, breath * 0.012);
    this.setJoint(this.microPoseMap, 'mixamorigSpine1', 0, 0, breath * 0.016);
    this.setJoint(this.microPoseMap, 'mixamorigSpine2', 0, -sway * 0.018 * idleScale, -breath * 0.018);

    this.setJoint(this.microPoseMap, 'mixamorigNeck', sway * 0.02 * idleScale, lookAround * 0.38 * idleScale, lookPitch * 0.45 * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigHead', sway * 0.022 * idleScale, lookAround * 0.62 * idleScale, lookPitch * 0.55 * idleScale);

    this.setJoint(this.microPoseMap, 'mixamorigLeftShoulder', breath * 0.014, 0, 0.015);
    this.setJoint(this.microPoseMap, 'mixamorigRightShoulder', -breath * 0.014, 0, 0.015);

    this.setJoint(this.microPoseMap, 'mixamorigLeftArm', -0.16 * idleScale, 0, (0.04 + handFloat * 0.03) * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigLeftForeArm', 0, 0, (0.22 + handFloat * 0.04) * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigLeftHand', handFloat * 0.04 * idleScale, 0, 0.04 * idleScale);

    this.setJoint(this.microPoseMap, 'mixamorigRightArm', 0.16 * idleScale, 0, (0.04 - handFloat * 0.03) * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigRightForeArm', 0, 0, (0.22 - handFloat * 0.04) * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigRightHand', -handFloat * 0.04 * idleScale, 0, 0.04 * idleScale);

    const curl = (0.14 + fingerRipple * 0.07) * idleScale;
    this.setJoint(this.microPoseMap, 'mixamorigLeftHandIndex1', 0, curl * 0.7, 0);
    this.setJoint(this.microPoseMap, 'mixamorigLeftHandIndex2', 0, curl * 0.9, 0);
    this.setJoint(this.microPoseMap, 'mixamorigLeftHandMiddle1', 0, curl * 0.85, 0);
    this.setJoint(this.microPoseMap, 'mixamorigLeftHandMiddle2', 0, curl, 0);
    this.setJoint(this.microPoseMap, 'mixamorigLeftHandRing1', 0, curl, 0);
    this.setJoint(this.microPoseMap, 'mixamorigLeftHandPinky1', 0, curl * 1.1, 0);

    this.setJoint(this.microPoseMap, 'mixamorigRightHandIndex1', 0, curl * 0.7, 0);
    this.setJoint(this.microPoseMap, 'mixamorigRightHandIndex2', 0, curl * 0.9, 0);
    this.setJoint(this.microPoseMap, 'mixamorigRightHandMiddle1', 0, curl * 0.85, 0);
    this.setJoint(this.microPoseMap, 'mixamorigRightHandMiddle2', 0, curl, 0);
    this.setJoint(this.microPoseMap, 'mixamorigRightHandRing1', 0, curl, 0);
    this.setJoint(this.microPoseMap, 'mixamorigRightHandPinky1', 0, curl * 1.1, 0);

    // Maintain narrow closed businessman legs in idle stance as well
    this.setJoint(this.microPoseMap, 'mixamorigLeftUpLeg', -0.11 * idleScale, 0, 0.02 * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigLeftFoot', 0.11 * idleScale, -0.22 * idleScale, 0);
    this.setJoint(this.microPoseMap, 'mixamorigRightUpLeg', 0.11 * idleScale, 0, -0.015 * idleScale);
    this.setJoint(this.microPoseMap, 'mixamorigRightFoot', -0.11 * idleScale, 0.22 * idleScale, 0);
  }

  private applyBlendedSkeleton(walkWeight: number, thinkWeight: number, reactWeight: number) {
    const restWeight = Math.max(0, 1 - walkWeight);
    const gestureWeight = Math.min(1, thinkWeight + reactWeight);
    const armSuppress = Math.max(0, 1 - gestureWeight * 0.85);
    const legSuppress = Math.max(0, 1 - gestureWeight * 0.85);

    for (const name of this.activeJointNames) {
      const data = this.bones.get(name);
      if (!data) continue;

      const w = this.walkPoseMap.get(name)!;
      const t = this.thinkPoseMap.get(name)!;
      const r = this.reactPoseMap.get(name)!;
      const m = this.microPoseMap.get(name)!;
      const out = this.finalPoseMap.get(name)!;

      const tScale = restWeight * thinkWeight;
      const rScale = restWeight * reactWeight;
      const mScale = 1 - walkWeight * 0.85;
      const isArmOrHand =
        name.startsWith('mixamorigRightArm') ||
        name.startsWith('mixamorigRightForeArm') ||
        name.startsWith('mixamorigRightHand') ||
        name.startsWith('mixamorigLeftArm') ||
        name.startsWith('mixamorigLeftForeArm') ||
        name.startsWith('mixamorigLeftHand');
      const isLegOrFoot =
        name.startsWith('mixamorigLeftUpLeg') ||
        name.startsWith('mixamorigLeftLeg') ||
        name.startsWith('mixamorigLeftFoot') ||
        name.startsWith('mixamorigRightUpLeg') ||
        name.startsWith('mixamorigRightLeg') ||
        name.startsWith('mixamorigRightFoot');

      const microWeight = isArmOrHand
        ? mScale * armSuppress
        : isLegOrFoot
          ? mScale * legSuppress
          : mScale;

      out.rx = w.rx * walkWeight + t.rx * tScale + r.rx * rScale + m.rx * microWeight;
      out.ry = w.ry * walkWeight + t.ry * tScale + r.ry * rScale + m.ry * microWeight;
      out.rz = w.rz * walkWeight + t.rz * tScale + r.rz * rScale + m.rz * microWeight;

      _euler.set(out.rx, out.ry, out.rz, 'YXZ');
      _modelRot.setFromEuler(_euler);

      _localDelta
        .copy(data.restWorldInvQuat)
        .multiply(_modelRot)
        .multiply(data.restWorldQuat);

      data.bone.quaternion.copy(data.restLocalQuat).multiply(_localDelta);
    }

    const hips = this.bones.get('mixamorigHips');
    if (hips) {
      const walkBob = Math.abs(Math.sin(this.walkPhase)) * 0.009 * walkWeight;
      hips.bone.position.set(hips.restPos.x, hips.restPos.y + walkBob, hips.restPos.z);
    }
  }

  getWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.root.position);
  }

  getForwardDirection(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.forwardDir);
  }

  getAllTextures(): THREE.Texture[] {
    const textures = new Set<THREE.Texture>();
    if (!this.model) return [];
    this.model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshStandardMaterial;
        if (std.map) textures.add(std.map);
        if (std.normalMap) textures.add(std.normalMap);
        if (std.roughnessMap) textures.add(std.roughnessMap);
        if (std.metalnessMap) textures.add(std.metalnessMap);
        if (std.emissiveMap) textures.add(std.emissiveMap);
        if (std.aoMap) textures.add(std.aoMap);
      }
    });
    return Array.from(textures);
  }

  private emitFootstep(isLeft: boolean, elapsed: number, strength: number) {
    const boneName = isLeft ? 'mixamorigLeftFoot' : 'mixamorigRightFoot';
    const footData = this.bones.get(boneName);
    let fx = this.root.position.x;
    let fz = this.root.position.z;

    if (footData) {
      footData.bone.getWorldPosition(_footWorld);
      fx = _footWorld.x;
      fz = _footWorld.z;
    } else {
      _sideVec.crossVectors(_up, this.forwardDir).normalize();
      const sideSign = isLeft ? 0.12 : -0.12;
      fx += _sideVec.x * sideSign;
      fz += _sideVec.z * sideSign;
    }

    const slot = this.stepImpulses[this.stepCursor];
    slot.set(fx, fz, elapsed, strength);
    this.stepCursor = (this.stepCursor + 1) % MAX_STEP_IMPULSES;
  }

  update(
    dt: number,
    elapsed: number,
    scrollProgress: number,
    activeProjectIndex: number,
    focusStrength: number,
    focusedPanelTarget: THREE.Vector3,
  ) {
    const safeDt = Math.min(dt, 0.05);

    const pathT = THREE.MathUtils.clamp(scrollProgress, 0, 1);
    this.sampleWalkPosition(pathT, _pos);

    const prevX = this.root.position.x;
    const prevZ = this.root.position.z;
    this.root.position.x = THREE.MathUtils.damp(this.root.position.x, _pos.x, 13.5, safeDt);
    this.root.position.z = THREE.MathUtils.damp(this.root.position.z, _pos.z, 13.5, safeDt);

    const dx = this.root.position.x - prevX;
    const dz = this.root.position.z - prevZ;
    const distToTarget = Math.hypot(_pos.x - this.root.position.x, _pos.z - this.root.position.z);
    const moveSpeed = Math.hypot(dx, dz) / Math.max(safeDt, 0.001);
    const scrollDelta = Math.abs(scrollProgress - this.lastScrollProgress);
    this.lastScrollProgress = scrollProgress;

    // Walk briskly whenever scrolling or catching up along the gallery path
    const activelyScrolling = scrollDelta > 0.00003 || moveSpeed > 0.025 || distToTarget > 0.03;
    if (activelyScrolling) {
      this.walkHoldTimer = 0.28;
    } else {
      this.walkHoldTimer = Math.max(0, this.walkHoldTimer - safeDt);
    }

    const isWalking = activelyScrolling || this.walkHoldTimer > 0;
    const targetWalkWeight = isWalking ? 1.0 : 0.0;
    this.currentWalkWeight = THREE.MathUtils.damp(this.currentWalkWeight, targetWalkWeight, 8.5, safeDt);

    // Brisk, responsive executive walk cadence synced to scroll speed (4.4..6.4 rad/s)
    const walkFreq = isWalking
      ? THREE.MathUtils.clamp(4.4 + moveSpeed * 1.15, 4.4, 6.4)
      : 3.8;
    this.walkPhase += safeDt * walkFreq * Math.max(0.12, this.currentWalkWeight);

    // When paused in front of a card, smoothly cycle between Thinking & Reacting (thumbs-up + nod)
    if (!isWalking) {
      this.dwellTime += safeDt;
    } else {
      this.dwellTime = Math.max(0, this.dwellTime - safeDt * 3.2);
    }

    const cyclePos = this.dwellTime % 9.0;
    const wantsReact = !isWalking && cyclePos >= 4.4 && cyclePos <= 7.8;
    const wantsThink = !isWalking && !wantsReact && (focusStrength > 0.2 || cyclePos < 4.0);

    const targetThinkWeight = wantsThink ? 0.94 : 0.0;
    const targetReactWeight = wantsReact ? 0.96 : 0.0;

    this.currentThinkWeight = THREE.MathUtils.damp(this.currentThinkWeight, targetThinkWeight, 3.6, safeDt);
    this.currentReactWeight = THREE.MathUtils.damp(this.currentReactWeight, targetReactWeight, 3.8, safeDt);

    const trSum = this.currentThinkWeight + this.currentReactWeight;
    const normThink = trSum > 1 ? this.currentThinkWeight / trSum : this.currentThinkWeight;
    const normReact = trSum > 1 ? this.currentReactWeight / trSum : this.currentReactWeight;

    // Anchor facing smoothly toward the curved gallery wall / active website card (never turns around toward camera!)
    const wallBlend = THREE.MathUtils.smoothstep(pathT, 0.34, 0.54);
    let gazeDestX = focusedPanelTarget.x;
    let gazeDestZ = focusedPanelTarget.z;
    if (this.galleryPanelLookPath) {
      const galleryU = THREE.MathUtils.clamp((pathT - 0.54) / 0.45, 0, 1);
      this.galleryPanelLookPath.getPoint(galleryU, _nextPos);
      gazeDestX = _nextPos.x;
      gazeDestZ = _nextPos.z;
    }
    const hasHeroTarget = activeProjectIndex >= 0 && activeProjectIndex < WEBIFC_PROJECTS.length;
    const destX = hasHeroTarget
      ? THREE.MathUtils.lerp(-5.0, gazeDestX, wallBlend)
      : -5.0;
    const destZ = hasHeroTarget
      ? THREE.MathUtils.lerp(-11.5, gazeDestZ, wallBlend)
      : -11.5;

    this.currentGazeTarget.x = THREE.MathUtils.damp(this.currentGazeTarget.x, destX, 7.0, safeDt);
    this.currentGazeTarget.z = THREE.MathUtils.damp(this.currentGazeTarget.z, destZ, 7.0, safeDt);

    _lookDir.copy(this.currentGazeTarget).sub(this.root.position);
    _lookDir.y = 0;
    if (_lookDir.lengthSq() > 0.0001) {
      _lookDir.normalize();
    } else {
      _lookDir.set(0, 0, -1);
    }

    // Add only a subtle clamped turn (<= ~20 deg) toward the forward gallery path while stepping
    if (this.currentWalkWeight > 0.02) {
      this.sampleWalkTangent(pathT, _nextPos);
      if (_nextPos.lengthSq() > 0.0001 && _lookDir.dot(_nextPos) > -0.3) {
        _lookDir.lerp(_nextPos, 0.24 * this.currentWalkWeight).normalize();
      }
    }

    if (_lookDir.lengthSq() > 0.0001) {
      this.forwardDir.copy(_lookDir);
      _negLookDir.copy(_lookDir).negate();
      _rotMat.lookAt(_zero, _negLookDir, _up);
      _targetQuat.setFromRotationMatrix(_rotMat);
      this.root.quaternion.slerp(_targetQuat, 1 - Math.exp(-6.8 * safeDt));
    }

    if (this.bones.size > 0) {
      this.computeWalkPose(this.walkPhase);
      this.computeThinkPose(elapsed, this.dwellTime);
      this.computeReactPose(elapsed, this.dwellTime);
      this.computeMicroPose(elapsed, this.currentWalkWeight);
      this.applyBlendedSkeleton(this.currentWalkWeight, normThink, normReact);
    }

    // Emit water footstep splash impulses on every left/right heel strike & initial walk step
    const currCos = Math.cos(this.walkPhase);
    if (this.currentWalkWeight > 0.22) {
      const stepStrength = THREE.MathUtils.clamp(0.75 + moveSpeed * 0.35, 0.75, 1.35);
      if (!this.wasWalking) {
        this.emitFootstep(Math.sin(this.walkPhase) >= 0, elapsed, stepStrength);
      } else if (this.prevStepCos >= 0 && currCos < 0) {
        this.emitFootstep(true, elapsed, stepStrength);
      } else if (this.prevStepCos <= 0 && currCos > 0) {
        this.emitFootstep(false, elapsed, stepStrength);
      }
    }
    this.prevStepCos = currCos;
    this.wasWalking = this.currentWalkWeight > 0.22;
  }

  dispose() {
    this.bones.clear();
    if (!this.model) return;
    this.model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        const disposeMat = (m: THREE.Material) => {
          const std = m as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          m.dispose();
        };
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach(disposeMat);
        } else if (mesh.material) {
          disposeMat(mesh.material);
        }
      }
    });
  }
}
