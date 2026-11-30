import * as THREE from 'three';
import { GalleryCameraFrame } from './CurvedGallery';

const _desiredPos = new THREE.Vector3();
const _desiredLook = new THREE.Vector3();
const _followCamPos = new THREE.Vector3();
const _followLook = new THREE.Vector3();
const _backDir = new THREE.Vector3();
const _sideDir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private introPosCurve: THREE.CatmullRomCurve3;
  private introLookCurve: THREE.CatmullRomCurve3;
  private mobileIntroPosCurve: THREE.CatmullRomCurve3;
  private mobileIntroLookCurve: THREE.CatmullRomCurve3;
  private galleryPosCurve: THREE.CatmullRomCurve3 | null = null;
  private galleryLookCurve: THREE.CatmullRomCurve3 | null = null;

  private currentPos = new THREE.Vector3(-34, 4.7, 31);
  private currentLook = new THREE.Vector3(3, 2.3, -9);
  private currentFov = 52;
  private pointerX = 0;
  private pointerY = 0;
  private introDollyZ = 3.0;

  constructor(aspect: number) {
    const isPortraitInitial = aspect < 0.85;
    if (isPortraitInitial) {
      this.currentPos.set(-16.5, 3.4, 24.5);
      this.currentLook.set(0.5, 2.2, -9.5);
      this.currentFov = 62;
    }

    this.camera = new THREE.PerspectiveCamera(this.currentFov, aspect, 0.15, 250);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);

    // Desktop intro curves: wide outer-left sweep -> curved wall glide -> overhead spotlight pass
    this.introPosCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-34.0, 4.7, 28.0),
        new THREE.Vector3(-21.5, 4.9, 19.0),
        new THREE.Vector3(-9.5, 5.8, 10.5),
        new THREE.Vector3(-0.6, 13.6, 3.2),
        new THREE.Vector3(0.4, 2.35, 3.6),
      ],
      false,
      'catmullrom',
      0.5,
    );

    this.introLookCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(3.0, 2.4, -9.0),
        new THREE.Vector3(2.2, 2.4, -8.5),
        new THREE.Vector3(0.6, 2.1, -5.8),
        new THREE.Vector3(-0.2, 0.0, -1.6),
        new THREE.Vector3(-2.8, 2.4, -10.5),
      ],
      false,
      'catmullrom',
      0.5,
    );

    // Dedicated portrait mobile intro curves: centered hall framing, dark sky headroom behind intro headline
    this.mobileIntroPosCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-16.5, 3.4, 21.5),
        new THREE.Vector3(-11.2, 3.7, 17.5),
        new THREE.Vector3(-5.6, 4.3, 12.8),
        new THREE.Vector3(-1.2, 8.2, 6.2),
        new THREE.Vector3(0.2, 1.85, 4.4),
      ],
      false,
      'catmullrom',
      0.5,
    );

    this.mobileIntroLookCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0.5, 2.2, -9.5),
        new THREE.Vector3(0.2, 2.85, -8.5),
        new THREE.Vector3(-1.0, 3.15, -6.5),
        new THREE.Vector3(-2.2, 1.35, -2.8),
        new THREE.Vector3(-3.8, 2.2, -9.5),
      ],
      false,
      'catmullrom',
      0.5,
    );
  }

  setGalleryFrames(frames: GalleryCameraFrame[], aspect: number, isPortraitOrMobile: boolean) {
    if (frames.length < 2) return;

    const safeAspect = Math.max(0.38, aspect);
    const camDist = isPortraitOrMobile
      ? THREE.MathUtils.clamp(4.75 / Math.max(safeAspect, 0.42), 7.6, 10.4)
      : THREE.MathUtils.clamp(8.9 + Math.max(0, 1.55 - safeAspect) * 2.2, 8.9, 10.4);
    const camSide = isPortraitOrMobile ? 0.38 : 0.55;
    const camY = isPortraitOrMobile ? 1.48 : 1.85;
    const lookSide = isPortraitOrMobile ? 0.0 : -0.05;
    const lookY = isPortraitOrMobile ? 2.12 : 2.08;

    const posPts = frames.map((f) =>
      f.panelCenter
        .clone()
        .addScaledVector(f.inwardNormal, camDist)
        .addScaledVector(f.tangent, camSide)
        .setY(camY),
    );

    const lookPts = frames.map((f) =>
      f.panelCenter
        .clone()
        .addScaledVector(f.tangent, lookSide)
        .setY(lookY),
    );

    this.galleryPosCurve = new THREE.CatmullRomCurve3(posPts, false, 'catmullrom', 0.5);
    this.galleryLookCurve = new THREE.CatmullRomCurve3(lookPts, false, 'catmullrom', 0.5);
  }

  setPointer(nx: number, ny: number) {
    this.pointerX = THREE.MathUtils.clamp(nx, -1, 1);
    this.pointerY = THREE.MathUtils.clamp(ny, -1, 1);
  }

  setIntroDollyZ(zOffset: number) {
    this.introDollyZ = zOffset;
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(
    dt: number,
    scrollProgress: number,
    characterPos: THREE.Vector3,
    focusedPanelTarget: THREE.Vector3,
    focusStrength: number,
    isMobile: boolean,
  ) {
    const safeDt = Math.min(dt, 0.05);
    const transitionStart = 0.44;
    const transitionEnd = 0.54;

    const aspect = Math.max(0.38, this.camera.aspect);
    const isPortraitMobile = isMobile || aspect < 0.85;

    // 1. Compute intro spline pose (dedicated portrait curve on mobile vs wide sweep on desktop)
    const introT = THREE.MathUtils.clamp(scrollProgress / transitionEnd, 0, 1);
    if (isPortraitMobile) {
      this.mobileIntroPosCurve.getPointAt(introT, _desiredPos);
      this.mobileIntroLookCurve.getPointAt(introT, _desiredLook);
    } else {
      this.introPosCurve.getPointAt(introT, _desiredPos);
      this.introLookCurve.getPointAt(introT, _desiredLook);
    }

    const introStartFov = isPortraitMobile ? 62 : 52;
    const introEndFov = isPortraitMobile ? 58 : 45;
    let targetFov = THREE.MathUtils.lerp(introStartFov, introEndFov, introT);

    // 2. Blend seamlessly into continuous face-on gallery spline across all 13 websites
    if (scrollProgress > transitionStart) {
      const followBlend = THREE.MathUtils.smoothstep(scrollProgress, transitionStart, transitionEnd);

      if (this.galleryPosCurve && this.galleryLookCurve) {
        const galleryU = THREE.MathUtils.clamp((scrollProgress - 0.54) / 0.45, 0, 1);
        this.galleryPosCurve.getPoint(galleryU, _followCamPos);
        this.galleryLookCurve.getPoint(galleryU, _followLook);
      } else {
        _backDir.copy(characterPos).sub(focusedPanelTarget);
        _backDir.y = 0;
        if (_backDir.lengthSq() < 0.001) {
          _backDir.set(0, 0, 1);
        } else {
          _backDir.normalize();
        }

        _sideDir.crossVectors(_up, _backDir).normalize();

        const camDist = isPortraitMobile
          ? THREE.MathUtils.clamp(3.15 / Math.max(aspect, 0.42), 5.0, 7.6)
          : 5.4;
        const sideOffset = isPortraitMobile ? 0.28 : 0.65;
        _followCamPos
          .copy(characterPos)
          .addScaledVector(_backDir, camDist)
          .addScaledVector(_sideDir, sideOffset);
        _followCamPos.y = isPortraitMobile ? 1.48 : 1.85;

        _followLook.copy(focusedPanelTarget).lerp(characterPos, isPortraitMobile ? 0.08 : 0.1);
        _followLook.y = isPortraitMobile
          ? THREE.MathUtils.lerp(1.9, 2.12, focusStrength)
          : THREE.MathUtils.lerp(2.0, 2.08, focusStrength);
      }

      _desiredPos.lerp(_followCamPos, followBlend);
      _desiredLook.lerp(_followLook, followBlend);
      targetFov = THREE.MathUtils.lerp(targetFov, isPortraitMobile ? 58 : 44, followBlend);
    }

    // Apply initial load dolly-in (z + 3 -> z) smoothly
    _desiredPos.z += this.introDollyZ;

    // Subtle tactile pointer parallax without breaking framing
    _desiredPos.x += this.pointerX * 0.24;
    _desiredPos.y += this.pointerY * 0.14;

    // Responsive exponential damping that stays locked to each focused panel
    this.currentPos.x = THREE.MathUtils.damp(this.currentPos.x, _desiredPos.x, 14.0, safeDt);
    this.currentPos.y = THREE.MathUtils.damp(this.currentPos.y, _desiredPos.y, 14.0, safeDt);
    this.currentPos.z = THREE.MathUtils.damp(this.currentPos.z, _desiredPos.z, 14.0, safeDt);

    this.currentLook.x = THREE.MathUtils.damp(this.currentLook.x, _desiredLook.x, 16.0, safeDt);
    this.currentLook.y = THREE.MathUtils.damp(this.currentLook.y, _desiredLook.y, 16.0, safeDt);
    this.currentLook.z = THREE.MathUtils.damp(this.currentLook.z, _desiredLook.z, 16.0, safeDt);

    this.currentFov = THREE.MathUtils.damp(this.currentFov, targetFov, 12.0, safeDt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }
}
