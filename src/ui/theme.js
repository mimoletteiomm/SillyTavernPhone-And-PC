export const WALLPAPERS = {
    aurora: 'radial-gradient(120% 80% at 10% 10%, #7f5af0 0%, transparent 55%), radial-gradient(90% 70% at 90% 30%, #2cb67d 0%, transparent 55%), radial-gradient(120% 90% at 50% 100%, #ff6ac1 0%, transparent 60%), #0b0b1a',
    sunset: 'radial-gradient(120% 90% at 20% 0%, #ffb86b 0%, transparent 60%), radial-gradient(100% 80% at 100% 60%, #ff5e8a 0%, transparent 60%), linear-gradient(180deg, #4b1d6b, #1d0b2e)',
    ocean: 'radial-gradient(110% 70% at 80% 0%, #4fd1ff 0%, transparent 55%), radial-gradient(120% 90% at 0% 100%, #2340a8 0%, transparent 60%), linear-gradient(180deg, #06223a, #020b16)',
    rose: 'radial-gradient(100% 70% at 30% 10%, #ffd1dc 0%, transparent 60%), radial-gradient(120% 90% at 100% 100%, #ff7aa2 0%, transparent 60%), linear-gradient(180deg, #ffb3c7, #b33a68)',
    mint: 'radial-gradient(100% 70% at 0% 0%, #b8ffdf 0%, transparent 60%), radial-gradient(120% 90% at 100% 100%, #00a7a0 0%, transparent 60%), linear-gradient(180deg, #4fd1b0, #0b5b63)',
    midnight: 'radial-gradient(80% 60% at 70% 20%, #3a2d7a 0%, transparent 60%), radial-gradient(100% 80% at 10% 90%, #12305e 0%, transparent 60%), #05050c',
    noir: 'linear-gradient(160deg, #1c1c1e 0%, #000 100%)',
};

export function wallpaperCss(s) {
    if (s.wallpaper === 'custom' && s.customWallpaper) {
        return `center / cover no-repeat url("${String(s.customWallpaper).replace(/["\\]/g, '')}")`;
    }
    return WALLPAPERS[s.wallpaper] ?? WALLPAPERS.aurora;
}

export const SKINS = [
    { id: 'classic', label: 'Classic', colors: ['#0a84ff', '#30d158', '#1c1c1e'] },
    { id: 'neon', label: 'Neon City', colors: ['#ff2d78', '#00e5ff', '#8d42ff'] },
    { id: 'noir', label: 'Noir d\'Or', colors: ['#f0d49a', '#d9ab5e', '#16130e'] },
    { id: 'porcelain', label: 'Porcelain', colors: ['#5a92ff', '#e8ecf5', '#ffffff'] },
    { id: 'pastel', label: 'Pastel', colors: ['#ff9ec7', '#b79bff', '#8dcfff'] },
    { id: 'amoled', label: 'AMOLED', colors: ['#00e88f', '#151515', '#000000'] },
    { id: 'lcd', label: 'Retro LCD', colors: ['#242e12', '#869c40', '#a7bd5e'] },
    // Packs: each brings its own colours, wallpaper and frame.
    { id: 'sakura', label: 'Sakura', theme: 'light', pack: true, colors: ['#e85d96', '#f7a1c4', '#fff5f8'] },
    { id: 'rain', label: 'Rainy Night', theme: 'dark', pack: true, colors: ['#5aa9ff', '#7b6cff', '#070b14'] },
    { id: 'starfall', label: 'Starfall', theme: 'dark', pack: true, colors: ['#a58bff', '#6fd3ff', '#07061a'] },
    { id: 'forest', label: 'Fireflies', theme: 'dark', pack: true, colors: ['#7fce6a', '#2f9e75', '#08110c'] },
    { id: 'heaven', label: 'Heaven', theme: 'light', pack: true, colors: ['#c8901c', '#ebc45c', '#fffaf0'] },
    { id: 'hell', label: 'Underworld', theme: 'dark', pack: true, colors: ['#ff4d4d', '#c2185b', '#100406'] },
    { id: 'bunny', label: 'Cotton Bunny', theme: 'light', pack: true, colors: ['#8f6be8', '#ff8fc0', '#fdf7ff'] },
    { id: 'abyss', label: 'Deep Sea', theme: 'dark', pack: true, colors: ['#2fd3c6', '#2a7de1', '#031217'] },
];
