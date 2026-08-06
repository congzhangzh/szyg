// 手写内联 SVG，无外部依赖、无 CDN。
// 关键约束：硅基（芯片轮廓）与碳基（人形剪影）必须仅凭图形就能分辨，不依赖颜色。

const SVG = (body: string, size = 24): string =>
  `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** 测试管理：清单板 + 分流箭头 —— 「派工」 */
export const iconManager = (size?: number): string => SVG(
  `<rect x="3.5" y="3.5" width="10" height="14" rx="2"/>
   <path d="M6.8 3.5h3.4a1 1 0 0 1 1 1v1.2H5.8V4.5a1 1 0 0 1 1-1Z" fill="currentColor" stroke="none"/>
   <path d="M6.4 9.6h4.6M6.4 12.8h3"/>
   <path d="M13.5 8.4h3.6a2 2 0 0 1 2 2v.6M13.5 15.2h3.6a2 2 0 0 0 2-2v-.6"/>
   <path d="M17.6 8.9l1.5 1.5-1.5 1.5M17.6 13.7l1.5-1.5-1.5-1.5" stroke-width="1.5"/>`,
  size,
);

/** 数字员工：芯片轮廓 + 引脚，内嵌运算符 */
export const iconSilicon = (operators: string, size?: number): string => SVG(
  `<rect x="6.2" y="6.2" width="11.6" height="11.6" rx="2.6"/>
   <path d="M9.6 2.9v3.3M14.4 2.9v3.3M9.6 17.8v3.3M14.4 17.8v3.3M2.9 9.6h3.3M2.9 14.4h3.3M17.8 9.6h3.3M17.8 14.4h3.3"/>
   <text x="12" y="12.3" text-anchor="middle" dominant-baseline="central" font-size="6.6" font-weight="700" fill="currentColor" stroke="none" letter-spacing="-.5">${operators}</text>`,
  size,
);

/** 碳基员工：人形剪影 */
export const iconCarbon = (size?: number): string => SVG(
  `<circle cx="12" cy="7.8" r="3.6"/>
   <path d="M4.8 20.2a7.2 7.2 0 0 1 14.4 0"/>`,
  size,
);

/** 平台：盾 + 锁扣 —— 「强制执行」 */
export const iconPlatform = (size?: number): string => SVG(
  `<path d="M12 2.8l7.2 2.9v5.6c0 4.3-3 7.8-7.2 8.7-4.2-.9-7.2-4.4-7.2-8.7V5.7L12 2.8Z"/>
   <path d="M9.9 11.4V9.9a2.1 2.1 0 0 1 4.2 0v1.5"/>
   <rect x="8.9" y="11.4" width="6.2" height="4.6" rx="1.2"/>`,
  size,
);

// ── 多维表格字段类型图标（12px，Bitable 的识别信号之一） ──

const FIELD = (body: string): string =>
  `<svg class="field-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** 单行文本 */
export const fieldText = (): string => FIELD(`<path d="M3 4.5h10M3 8h10M3 11.5h6"/>`);
/** 人员 */
export const fieldPerson = (): string => FIELD(`<circle cx="8" cy="5.6" r="2.4"/><path d="M3.4 13.2a4.6 4.6 0 0 1 9.2 0"/>`);
/** 日期 */
export const fieldDate = (): string => FIELD(`<rect x="2.6" y="3.4" width="10.8" height="10" rx="1.6"/><path d="M5.4 2.2v2.4M10.6 2.2v2.4M2.6 6.8h10.8"/>`);
/** 单选 */
export const fieldSelect = (): string => FIELD(`<circle cx="8" cy="8" r="5.4"/><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none"/>`);
/** 流程 / LangGraph */
export const fieldFlow = (): string => FIELD(`<circle cx="3.4" cy="8" r="1.7"/><circle cx="8" cy="8" r="1.7"/><circle cx="12.6" cy="8" r="1.7"/><path d="M5.1 8h1.2M9.7 8h1.2"/>`);

// ── 杂项 ──

export const iconChevron = (): string =>
  `<svg class="chevron" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5L8 10.5L12 6.5"/></svg>`;

export const iconWarning = (): string =>
  `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.6l6 10.8H2L8 2.6Z"/><path d="M8 6.8v3M8 11.8v.1"/></svg>`;

export const iconBlocked = (): string =>
  `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>`;

export const iconPlay = (): string =>
  `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" stroke="none" aria-hidden="true"><path d="M5 3.4v9.2a.6.6 0 0 0 .93.5l7-4.6a.6.6 0 0 0 0-1l-7-4.6a.6.6 0 0 0-.93.5Z"/></svg>`;

export const iconGrid = (): string =>
  `<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6"/><path d="M2.2 6.4h11.6M6.5 6.4v6.8"/></svg>`;

export const iconBot = (): string =>
  `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5.4" width="10" height="7.6" rx="2.2"/><path d="M8 2.4v3M5.9 9h.01M10.1 9h.01"/></svg>`;
