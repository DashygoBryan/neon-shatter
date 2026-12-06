/**
 * Three midnight-neon color themes matching the backend `theme` enum:
 * - cyber_cyan_pink
 * - aurora_violet_blue
 * - lava_amber
 */

export const DEFAULT_THEME_ID = 'cyber_cyan_pink';

export const THEMES = Object.freeze({
  cyber_cyan_pink: Object.freeze({
    id: 'cyber_cyan_pink',
    name: '赛博青粉',
    englishName: 'Cyber Cyan Pink',
    swatches: ['#22f2ff', '#ff2e93', '#a855f7'],
    canvas: {
      bgCenter: '#0d1430',
      bgMid: '#070a1c',
      bgEdge: '#03040c',
      nebulaA: 'rgba(34, 242, 255, 0.11)',
      nebulaB: 'rgba(255, 46, 147, 0.10)',
      starColors: ['#b8f6ff', '#ffc4e1', '#c7d2fe', '#ffffff'],
      primary: '#22f2ff',
      secondary: '#ff2e93',
      accent: '#b366ff',
      feverA: 'rgba(34, 242, 255, 0.42)',
      feverB: 'rgba(255, 46, 147, 0.44)',
      energyOrb: {
        core: '#ffffff',
        glow: '#22f2ff',
        trail: '#38f9d7',
      },
      orbital: {
        core: '#ffffff',
        inner: '#7ef9ff',
        outer: '#22f2ff',
        lock: '#ff2e93',
        spark: ['#ffffff', '#22f2ff', '#ff2e93', '#ffe95c'],
      },
      outpost: {
        planetA: 'rgba(34, 242, 255, 0.22)',
        planetB: 'rgba(179, 102, 255, 0.14)',
        horizonGlow: 'rgba(34, 242, 255, 0.16)',
        terrain: '#060a1b',
        terrainRim: 'rgba(34, 242, 255, 0.34)',
        hull: '#0c132d',
        hullEdge: 'rgba(34, 242, 255, 0.50)',
        weaponGlow: '#ff2e93',
        refineryGlow: '#22f2ff',
        spireGlow: '#b366ff',
        orbitalGlow: '#ffe95c',
      },
      crystals: {
        glass_shard: {
          fill: 'rgba(34, 242, 255, 0.24)',
          inner: 'rgba(186, 252, 255, 0.42)',
          stroke: '#3bf7ff',
          glow: '#00e5ff',
          particle: ['#22f2ff', '#8afaff', '#ffffff'],
        },
        prism_block: {
          fill: 'rgba(168, 85, 247, 0.30)',
          inner: 'rgba(216, 180, 254, 0.34)',
          stroke: '#d875ff',
          glow: '#a855f7',
          crack: '#fff4ff',
          particle: ['#c084fc', '#ff6ad5', '#67e8f9', '#ffffff'],
        },
        titan_core: {
          fill: 'rgba(255, 46, 147, 0.32)',
          inner: 'rgba(255, 130, 195, 0.44)',
          stroke: '#ff3b9a',
          glow: '#ff1f8e',
          ring: '#ffd166',
          crack: '#fff1a8',
          particle: ['#ff2e93', '#ff75b5', '#ffd166', '#ffffff'],
        },
        nova_core: {
          fill: 'rgba(255, 232, 92, 0.34)',
          inner: 'rgba(255, 252, 210, 0.65)',
          stroke: '#ffe95c',
          glow: '#38f9d7',
          pulse: '#5efce8',
          particle: ['#fff380', '#38f9d7', '#ff6bd6', '#ffffff'],
        },
      },
      gestures: {
        smash: {
          core: '#ffffff',
          ring: '#22f2ff',
          secondaryRing: '#ff2e93',
          spark: ['#ffffff', '#22f2ff', '#ff5cb8'],
        },
        slash: {
          core: '#ffffff',
          inner: '#5ef9ff',
          outer: '#ff2e93',
          spark: ['#ffffff', '#22f2ff', '#ff47a3'],
        },
        shockwave: {
          chargeRing: '#22f2ff',
          chargeCore: '#ff2e93',
          waveOuter: '#22f2ff',
          waveInner: '#ff2e93',
          spark: ['#ffffff', '#22f2ff', '#ff2e93', '#c084fc'],
        },
      },
    },
    cssVars: {
      '--bg-void': '#050712',
      '--accent-primary': '#22f2ff',
      '--accent-secondary': '#ff2e93',
      '--accent-tertiary': '#b366ff',
      '--accent-nova': '#ffe95c',
      '--accent-primary-rgb': '34, 242, 255',
      '--accent-secondary-rgb': '255, 46, 147',
      '--accent-tertiary-rgb': '179, 102, 255',
      '--glass-bg': 'rgba(10, 15, 36, 0.68)',
      '--glass-bg-strong': 'rgba(8, 12, 30, 0.88)',
      '--glass-border': 'rgba(34, 242, 255, 0.24)',
      '--glass-border-strong': 'rgba(255, 46, 147, 0.38)',
      '--glow-primary': '0 0 18px rgba(34, 242, 255, 0.38)',
      '--glow-secondary': '0 0 22px rgba(255, 46, 147, 0.42)',
    },
  }),

  aurora_violet_blue: Object.freeze({
    id: 'aurora_violet_blue',
    name: '极光紫蓝',
    englishName: 'Aurora Violet Blue',
    swatches: ['#38efcf', '#53a8ff', '#a96bff'],
    canvas: {
      bgCenter: '#10183c',
      bgMid: '#070b22',
      bgEdge: '#030510',
      nebulaA: 'rgba(56, 239, 207, 0.11)',
      nebulaB: 'rgba(169, 107, 255, 0.12)',
      starColors: ['#b7fff2', '#d7c4ff', '#bae6fd', '#ffffff'],
      primary: '#38efcf',
      secondary: '#a96bff',
      accent: '#53a8ff',
      feverA: 'rgba(56, 239, 207, 0.42)',
      feverB: 'rgba(169, 107, 255, 0.45)',
      energyOrb: {
        core: '#ffffff',
        glow: '#38efcf',
        trail: '#53a8ff',
      },
      orbital: {
        core: '#ffffff',
        inner: '#98ffec',
        outer: '#38efcf',
        lock: '#a96bff',
        spark: ['#ffffff', '#38efcf', '#53a8ff', '#a96bff'],
      },
      outpost: {
        planetA: 'rgba(83, 168, 255, 0.24)',
        planetB: 'rgba(169, 107, 255, 0.16)',
        horizonGlow: 'rgba(56, 239, 207, 0.16)',
        terrain: '#060a1e',
        terrainRim: 'rgba(56, 239, 207, 0.34)',
        hull: '#0d1433',
        hullEdge: 'rgba(56, 239, 207, 0.50)',
        weaponGlow: '#a96bff',
        refineryGlow: '#38efcf',
        spireGlow: '#53a8ff',
        orbitalGlow: '#7dffbf',
      },
      crystals: {
        glass_shard: {
          fill: 'rgba(83, 168, 255, 0.25)',
          inner: 'rgba(191, 226, 255, 0.42)',
          stroke: '#60b8ff',
          glow: '#3b82f6',
          particle: ['#60b8ff', '#93d5ff', '#ffffff'],
        },
        prism_block: {
          fill: 'rgba(56, 239, 207, 0.27)',
          inner: 'rgba(167, 255, 240, 0.38)',
          stroke: '#3ef5d4',
          glow: '#14e6c2',
          crack: '#ecfeff',
          particle: ['#38efcf', '#7dd3fc', '#c4b5fd', '#ffffff'],
        },
        titan_core: {
          fill: 'rgba(169, 107, 255, 0.34)',
          inner: 'rgba(219, 188, 255, 0.44)',
          stroke: '#b77cff',
          glow: '#9333ea',
          ring: '#38efcf',
          crack: '#f3e8ff',
          particle: ['#a96bff', '#d8b4fe', '#38efcf', '#ffffff'],
        },
        nova_core: {
          fill: 'rgba(125, 255, 191, 0.34)',
          inner: 'rgba(225, 255, 240, 0.65)',
          stroke: '#7dffbf',
          glow: '#38efcf',
          pulse: '#93c5fd',
          particle: ['#7dffbf', '#38efcf', '#c4b5fd', '#ffffff'],
        },
      },
      gestures: {
        smash: {
          core: '#ffffff',
          ring: '#38efcf',
          secondaryRing: '#a96bff',
          spark: ['#ffffff', '#38efcf', '#a96bff'],
        },
        slash: {
          core: '#ffffff',
          inner: '#6efce2',
          outer: '#8b5cf6',
          spark: ['#ffffff', '#38efcf', '#60b8ff'],
        },
        shockwave: {
          chargeRing: '#38efcf',
          chargeCore: '#a96bff',
          waveOuter: '#53a8ff',
          waveInner: '#a96bff',
          spark: ['#ffffff', '#38efcf', '#53a8ff', '#a96bff'],
        },
      },
    },
    cssVars: {
      '--bg-void': '#050816',
      '--accent-primary': '#38efcf',
      '--accent-secondary': '#a96bff',
      '--accent-tertiary': '#53a8ff',
      '--accent-nova': '#7dffbf',
      '--accent-primary-rgb': '56, 239, 207',
      '--accent-secondary-rgb': '169, 107, 255',
      '--accent-tertiary-rgb': '83, 168, 255',
      '--glass-bg': 'rgba(11, 16, 42, 0.68)',
      '--glass-bg-strong': 'rgba(9, 13, 35, 0.88)',
      '--glass-border': 'rgba(56, 239, 207, 0.24)',
      '--glass-border-strong': 'rgba(169, 107, 255, 0.40)',
      '--glow-primary': '0 0 18px rgba(56, 239, 207, 0.36)',
      '--glow-secondary': '0 0 22px rgba(169, 107, 255, 0.42)',
    },
  }),

  lava_amber: Object.freeze({
    id: 'lava_amber',
    name: '熔岩琥珀',
    englishName: 'Lava Amber',
    swatches: ['#ffaa2b', '#ff3d47', '#ffd966'],
    canvas: {
      bgCenter: '#261014',
      bgMid: '#14080c',
      bgEdge: '#080305',
      nebulaA: 'rgba(255, 170, 43, 0.12)',
      nebulaB: 'rgba(255, 61, 71, 0.11)',
      starColors: ['#ffe6b8', '#ffc4c4', '#ffd966', '#ffffff'],
      primary: '#ffaa2b',
      secondary: '#ff3d47',
      accent: '#ffd966',
      feverA: 'rgba(255, 170, 43, 0.44)',
      feverB: 'rgba(255, 61, 71, 0.46)',
      energyOrb: {
        core: '#ffffff',
        glow: '#ffd966',
        trail: '#ffaa2b',
      },
      orbital: {
        core: '#ffffff',
        inner: '#ffe48f',
        outer: '#ffaa2b',
        lock: '#ff3d47',
        spark: ['#ffffff', '#ffd966', '#ffaa2b', '#ff3d47'],
      },
      outpost: {
        planetA: 'rgba(255, 170, 43, 0.24)',
        planetB: 'rgba(255, 61, 71, 0.16)',
        horizonGlow: 'rgba(255, 140, 43, 0.18)',
        terrain: '#130709',
        terrainRim: 'rgba(255, 170, 43, 0.36)',
        hull: '#220e12',
        hullEdge: 'rgba(255, 170, 43, 0.52)',
        weaponGlow: '#ff3d47',
        refineryGlow: '#ffaa2b',
        spireGlow: '#ffd966',
        orbitalGlow: '#fff275',
      },
      crystals: {
        glass_shard: {
          fill: 'rgba(255, 209, 102, 0.26)',
          inner: 'rgba(255, 240, 195, 0.45)',
          stroke: '#ffd166',
          glow: '#ffae2b',
          particle: ['#ffd166', '#ffea9f', '#ffffff'],
        },
        prism_block: {
          fill: 'rgba(255, 132, 36, 0.32)',
          inner: 'rgba(255, 202, 138, 0.40)',
          stroke: '#ff8c2b',
          glow: '#ff6b1a',
          crack: '#fff6d6',
          particle: ['#ff9f1c', '#ffd166', '#ff5436', '#ffffff'],
        },
        titan_core: {
          fill: 'rgba(255, 48, 68, 0.34)',
          inner: 'rgba(255, 136, 128, 0.46)',
          stroke: '#ff3b4a',
          glow: '#ef233c',
          ring: '#ffd966',
          crack: '#fff0b3',
          particle: ['#ff3d47', '#ff8c2b', '#ffd966', '#ffffff'],
        },
        nova_core: {
          fill: 'rgba(255, 245, 140, 0.38)',
          inner: 'rgba(255, 253, 224, 0.72)',
          stroke: '#fff275',
          glow: '#ffaa2b',
          pulse: '#ff6b35',
          particle: ['#fff275', '#ffaa2b', '#ff3d47', '#ffffff'],
        },
      },
      gestures: {
        smash: {
          core: '#ffffff',
          ring: '#ffaa2b',
          secondaryRing: '#ff3d47',
          spark: ['#ffffff', '#ffd166', '#ff5a36'],
        },
        slash: {
          core: '#ffffff',
          inner: '#ffd966',
          outer: '#ff3d47',
          spark: ['#ffffff', '#ffaa2b', '#ff3d47'],
        },
        shockwave: {
          chargeRing: '#ffd166',
          chargeCore: '#ff3d47',
          waveOuter: '#ffaa2b',
          waveInner: '#ff3d47',
          spark: ['#ffffff', '#ffd966', '#ffaa2b', '#ff3d47'],
        },
      },
    },
    cssVars: {
      '--bg-void': '#0b0507',
      '--accent-primary': '#ffaa2b',
      '--accent-secondary': '#ff3d47',
      '--accent-tertiary': '#ffd966',
      '--accent-nova': '#fff275',
      '--accent-primary-rgb': '255, 170, 43',
      '--accent-secondary-rgb': '255, 61, 71',
      '--accent-tertiary-rgb': '255, 217, 102',
      '--glass-bg': 'rgba(28, 12, 16, 0.72)',
      '--glass-bg-strong': 'rgba(22, 9, 13, 0.90)',
      '--glass-border': 'rgba(255, 170, 43, 0.26)',
      '--glass-border-strong': 'rgba(255, 61, 71, 0.42)',
      '--glow-primary': '0 0 18px rgba(255, 170, 43, 0.38)',
      '--glow-secondary': '0 0 22px rgba(255, 61, 71, 0.44)',
    },
  }),
});

export const THEME_LIST = Object.freeze([
  THEMES.cyber_cyan_pink,
  THEMES.aurora_violet_blue,
  THEMES.lava_amber,
]);

export function isValidTheme(themeId) {
  return typeof themeId === 'string' && Object.prototype.hasOwnProperty.call(THEMES, themeId);
}

export function getTheme(themeId) {
  return isValidTheme(themeId) ? THEMES[themeId] : THEMES[DEFAULT_THEME_ID];
}

export function applyThemeToDocument(themeId) {
  const theme = getTheme(themeId);
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  for (const [key, value] of Object.entries(theme.cssVars)) {
    root.style.setProperty(key, value);
  }
  return theme;
}
