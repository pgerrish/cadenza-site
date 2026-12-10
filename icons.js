const parts={
 library:'<path d="M3 4h3v16H3zM9 4h3v16H9zM14 6l3-1 4.4 14-3 .9z"/>',
 bookmark:'<path d="M6.5 4h11v16l-5.5-3.6L6.5 20z"/>',
 recordings:'<path d="M3 10v4m3-7v10m3-13v16m3-11v6m3-10v14m3-12v10m3-7v4"/>',
 tuner:'<path d="M8 3v7a4 4 0 0 0 8 0V3m-4 11v7M6.5 3H9m6 0h2.5M10.5 21h3"/>',
 metronome:'<path d="M9 3 4 21h16L15 3zm1 13 7-10m-2.7 2.5 1.8 1.2M7.5 18h9"/>',
 headphones:'<path d="M4 14v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="12" width="3.8" height="7.5" rx="1.8"/><rect x="16.7" y="12" width="3.8" height="7.5" rx="1.8"/>',
 search:'<circle cx="10.5" cy="10.5" r="6.4"/><path d="m15.4 15.4 4.5 4.5"/>',
 grid:'<rect x="3.5" y="3.5" width="7" height="7" rx=".9"/><rect x="13.5" y="3.5" width="7" height="7" rx=".9"/><rect x="3.5" y="13.5" width="7" height="7" rx=".9"/><rect x="13.5" y="13.5" width="7" height="7" rx=".9"/>',
 list:'<path d="M9 6h11M9 12h11M9 18h11M4 6h.8M4 12h.8M4 18h.8"/>',
 sliders:'<path d="M3 8h7m4 0h7M3 16h3m4 0h11"/><circle cx="12" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>',
 chevron:'<path d="m7 10 5 5 5-5"/>',book:'<path d="M3 5.5c3.5-1.4 6.4-1 9 1 2.6-2 5.5-2.4 9-1v13.2c-3.3-1.4-6.4-1-9 1-2.6-2-5.5-2.4-9-1zM12 6.5v13"/>',
 note:'<path d="M9 17V6l10-2v11M9 9l10-2"/><ellipse cx="6.5" cy="17.6" rx="2.6" ry="1.9"/><ellipse cx="16.5" cy="15.6" rx="2.6" ry="1.9"/>',
 star:'<path d="m12 2 1.7 6.3L20 10l-6.3 1.7L12 18l-1.7-6.3L4 10l6.3-1.7zM19 15l.7 2.2L22 18l-2.3.8L19 21l-.7-2.2L16 18l2.3-.8z" fill="currentColor" stroke="none"/>',
 play:'<path d="M6.6 4.7a.7.7 0 0 1 1-.6l12 7.2a.8.8 0 0 1 0 1.4l-12 7.2a.7.7 0 0 1-1-.6z" fill="currentColor" stroke="none"/>',
 pause:'<path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor" stroke="none"/>',
 start:'<path d="M5 5v14"/><path d="M18 5 8 12l10 7z" fill="currentColor" stroke="none"/>',
 loop:'<path d="M4 9a4 4 0 0 1 4-4h10l-2-2m2 2-2 2M20 15a4 4 0 0 1-4 4H6l2 2m-2-2 2-2"/>',
 mic:'<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-3 0h6"/>',
 record:'<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',stop:'<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" stroke="none"/>',
 volume:'<path d="M3 9h4l5-4v14l-5-4H3zM15.5 8.5a5 5 0 0 1 0 7m2.8-9.8a9 9 0 0 1 0 12.6"/>',
 phone:'<rect x="6" y="2" width="12" height="20" rx="2.6"/><path d="M10 5h4m-3 14h2"/>',
 menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',down:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
 trash:'<path d="M4 6h16m-12 0 1-3h6l1 3m-10 0 1 15h10l1-15m-8 4v7m4-7v7"/>',minus:'<path d="M5 12h14"/>',plus:'<path d="M5 12h14m-7-7v14"/>',
 pencil:'<path d="m4 16-1 5 5-1L20 8l-4-4zM14 6l4 4"/>',expand:'<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
 clock:'<circle cx="12" cy="12" r="8.8"/><path d="M12 7v5l3 2"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.1"/>'
};
export function icon(name,size=18){return `<svg class="icon i-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${parts[name]||""}</svg>`;}
export const logo='<img src="./assets/favicon.svg" width="37" height="37" alt="">';
