import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { GridDensity } from './GradebookGrid';

interface GradebookViewState {
  /** Щільність сітки журналу (J-08): запамʼятовується на пристрої для всіх журналів. */
  density: GridDensity;
  setDensity: (density: GridDensity) => void;
}

export const useGradebookView = create<GradebookViewState>()(
  persist(
    (set) => ({
      density: 'comfortable',
      setDensity: (density) => set({ density }),
    }),
    {
      name: 'rozklad.gradebook-view',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ density: state.density }),
      version: 1,
    },
  ),
);
