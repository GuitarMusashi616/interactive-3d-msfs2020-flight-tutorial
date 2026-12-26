import { createElement, useLayoutEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { definitionOf } from '../aircraft/definitions';
import { type AircraftId } from '../config';
import { activeLivery } from '../localModels';
import { modelUrl, useModel, type ModelName } from './models';
import { prepareExterior } from './Exterior';

/** One extra livery model (e.g. a decal layer), in the exterior's frame. */
function LiveryPart({ aircraft, name, parent }: { aircraft: AircraftId; name: ModelName; parent: THREE.Object3D }) {
  const gltf = useModel(aircraft, name);
  const part = useMemo(() => {
    prepareExterior(gltf.scene, definitionOf(aircraft).exterior);
    return gltf.scene;
  }, [gltf.scene, aircraft]);
  useLayoutEffect(() => {
    parent.add(part);
    return () => void parent.remove(part);
  }, [parent, part]);
  return null;
}

/** The chosen livery's extra models, added to the exterior. */
export function LiveryParts({ aircraft, parent }: { aircraft: AircraftId; parent: THREE.Object3D }) {
  const livery = activeLivery(aircraft);
  const names = (livery?.models ?? []).map((m) => `liveries/${m.replace(/\.gltf$/, '')}` as ModelName);
  useLayoutEffect(
    () => () => {
      for (const n of names) useGLTF.clear(modelUrl(aircraft, n));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aircraft, names.join('|')],
  );
  return names.map((name) => createElement(LiveryPart, { key: name, aircraft, name, parent }));
}
