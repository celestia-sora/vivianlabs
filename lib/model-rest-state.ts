// cubism motions persist params between frames, so we snapshot/restore defaults + initial part opacities
export interface CubismRestModel {
  getParameterCount(): number;
  getParameterDefaultValue(index: number): number;
  setParameterValueByIndex(index: number, value: number): void;
  getModel(): { parts: { count: number; opacities: ArrayLike<number> } };
  setPartOpacityByIndex(index: number, value: number): void;
  saveParameters(): void;
}

export interface ModelRestState {
  parameters: number[];
  partOpacities: number[];
}

export function captureModelRestState(model: CubismRestModel): ModelRestState {
  return {
    parameters: Array.from({ length: model.getParameterCount() }, (_, i) => model.getParameterDefaultValue(i)),
    partOpacities: Array.from(model.getModel().parts.opacities),
  };
}

export function restoreModelRestState(model: CubismRestModel, rest: ModelRestState): void {
  for (let i = 0; i < Math.min(model.getParameterCount(), rest.parameters.length); i += 1) {
    model.setParameterValueByIndex(i, rest.parameters[i]);
  }
  for (let i = 0; i < Math.min(model.getModel().parts.count, rest.partOpacities.length); i += 1) {
    model.setPartOpacityByIndex(i, rest.partOpacities[i]);
  }
  // cubism reloads saved params after render, so update the baseline too
  model.saveParameters();
}
