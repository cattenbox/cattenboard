export const pageGridBackgroundClassName =
  'page-grid-background';

export const gridPageClassName =
  `h-screen overflow-hidden p-0 ${pageGridBackgroundClassName}`;

export const authActionsClassName = 'fixed right-6 top-6 z-50 flex items-center gap-2';

export const authPanelShellClassName =
  'grid min-h-screen w-full place-items-center px-6 py-12 [min-height:100dvh] max-[680px]:px-4 max-[680px]:py-16';

export const authRoutePageClassName =
  `min-h-screen overflow-auto p-px flex items-center justify-center flex-col ${pageGridBackgroundClassName}`;

export const panelClassName = 'rounded-xl glass-panel';

export const authConfigPanelClassName = `${panelClassName} mx-auto mt-28 w-[min(560px,calc(100vw-48px))] p-5`;

export const statusTextClassName = 'm-0 text-sm text-slate-500';

export const appShellClassName =
  `flex h-[100dvh] w-full overflow-hidden [min-height:100dvh] ${pageGridBackgroundClassName} max-[1050px]:flex-col`;

export const sidebarClassName =
  'z-50 flex h-screen w-[var(--sidebar-width,64px)] min-w-[var(--sidebar-width,64px)] max-w-[var(--sidebar-width,64px)] shrink-0 basis-[var(--sidebar-width,64px)] overflow-y-auto overflow-x-hidden flex-col items-center gap-2 rounded-none border-0 border-r border-[color:var(--line)] bg-[color:var(--glass-bg-strong)] bg-[image:var(--glass-sheen)] px-2.5 py-3 text-sidebar-foreground shadow-none backdrop-blur-[var(--glass-blur)] backdrop-saturate-[var(--glass-saturate)] max-[1050px]:h-auto max-[1050px]:min-h-0 max-[1050px]:w-full max-[1050px]:min-w-0 max-[1050px]:max-w-none max-[1050px]:basis-auto max-[1050px]:overflow-x-hidden max-[1050px]:overflow-y-visible max-[1050px]:flex-row max-[1050px]:justify-between max-[1050px]:border-r-0 max-[1050px]:border-b max-[1050px]:px-3 max-[1050px]:py-2';

export const sidebarContentClassName =
  'w-full items-center p-0 max-[1050px]:w-auto max-[1050px]:min-w-0 max-[1050px]:flex-row max-[1050px]:gap-2 max-[1050px]:overflow-x-auto';

export const sidebarFooterClassName =
  'w-full items-center p-0 max-[1050px]:w-auto max-[1050px]:shrink-0 max-[1050px]:flex-row max-[1050px]:gap-1.5';

export const sidebarFooterMenuClassName =
  'max-[1050px]:w-auto max-[1050px]:flex-row max-[1050px]:items-center max-[1050px]:gap-1.5';

export const railBrandClassName = 'grid size-10 shrink-0 place-items-center max-[680px]:size-9';

export const railNavClassName =
  'grid w-full place-items-center gap-4 max-[1050px]:mt-0 max-[1050px]:flex max-[1050px]:w-auto max-[1050px]:flex-row max-[1050px]:items-center max-[1050px]:gap-1.5';

export const railNavExpandedClassName =
  'grid w-full gap-3 max-[1050px]:mt-0 max-[1050px]:flex max-[1050px]:w-auto max-[1050px]:flex-row max-[1050px]:items-center max-[1050px]:gap-1.5';

export const railSpacerClassName = 'flex-1 max-[1050px]:hidden';

export const railButtonClassName =
  'grid size-10 shrink-0 place-items-center rounded-lg p-0 transition-colors [&>span]:sr-only max-[680px]:size-9';

export const railButtonExpandedClassName =
  'h-10 min-w-0 shrink justify-start rounded-lg px-2 transition-colors [&>span]:min-w-0 [&>span]:truncate max-[1050px]:grid max-[1050px]:size-10 max-[1050px]:shrink-0 max-[1050px]:place-items-center max-[1050px]:p-0 max-[1050px]:[&>span]:sr-only max-[680px]:size-9';

export function getRailNavClassName(labelsVisible: boolean) {
  return labelsVisible ? railNavExpandedClassName : railNavClassName;
}

export function getRailButtonClassName(labelsVisible: boolean, isActive = false) {
  const className = labelsVisible ? railButtonExpandedClassName : railButtonClassName;
  return isActive ? `${className} active` : className;
}

export const brandMarkClassName =
  'h-[30px] w-[30px] overflow-hidden rounded-lg border border-[color:var(--line)] bg-white bg-[url(/assets/cattenbox-icon.png)] bg-cover bg-center shadow-sm';

export const mainClassName =
  'min-w-0 flex-1 overflow-y-auto overflow-x-hidden [container-type:inline-size] px-[clamp(24px,5vw,72px)] pb-14 pt-10 max-[1050px]:px-4 max-[1050px]:py-6';

export const contentClassName = 'mx-auto grid w-full min-w-0 max-w-[1480px] grid-cols-1 gap-6';

export const subpageContentClassName = 'mx-0 grid w-full min-w-0 max-w-none grid-cols-1 gap-6';

export const homeHeaderClassName =
  'relative z-[60] mx-auto mb-4 flex min-h-14 w-full min-w-0 max-w-[1480px] items-center justify-between gap-5 rounded-none border-0 bg-transparent px-3 py-2.5 shadow-none backdrop-blur-none max-[680px]:flex-col max-[680px]:items-start';

export const homeSearchSlotClassName =
  'relative z-[60] flex min-w-0 flex-1 justify-center max-[680px]:order-3 max-[680px]:w-full max-[680px]:min-w-0 max-[680px]:justify-start';

export const subpageHeaderClassName =
  'relative z-[60] mx-0 mb-6 flex min-h-14 w-full min-w-0 max-w-none items-start justify-between gap-5 rounded-none border-0 bg-transparent px-3 py-2.5 shadow-none backdrop-blur-none max-[680px]:flex-col';

export const brandClassName = 'flex min-w-0 items-center gap-2';

export const headerActionsClassName = 'flex shrink-0 items-center justify-end gap-2 max-[680px]:w-full max-[680px]:flex-wrap max-[680px]:justify-start';

export const eyebrowClassName = 'text-xs font-semibold text-slate-500';

export const pageTitleClassName = 'm-0 text-[28px] font-black leading-tight text-slate-950';

export const sectionClassName = `${panelClassName} w-full min-w-0 max-w-none p-4`;

export const sectionFillClassName = `${sectionClassName} flex min-h-[calc(100vh-172px)] flex-col`;

export const sectionHeaderClassName =
  'mb-4 flex min-w-0 items-center justify-between gap-3 max-[680px]:flex-col max-[680px]:items-start';

export const sectionTitleClassName = 'm-0 text-base font-extrabold text-slate-950';

export const sectionActionsClassName = 'flex flex-wrap items-center justify-end gap-2 max-[680px]:w-full max-[680px]:justify-start';

export const generationPageClassName = 'grid w-full min-w-0 grid-cols-1 gap-7';

export const generationResultsSectionClassName = `${sectionClassName} grid grid-cols-1 gap-4`;

export const generationResultsGridClassName =
  'grid auto-rows-max content-start gap-3 grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] items-start';

export const generationResultsEmptyClassName = 'grid-cols-1 place-items-center content-center py-8';

export const quickActionsSectionClassName = 'grid min-w-0 grid-cols-1 gap-4';

export const quickActionGridClassName = 'grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-3';

export const cardShellClassName =
  'cursor-pointer rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-white dark:bg-slate-900/90 shadow-sm transition-all duration-300 hover:-translate-y-1.5 hover:shadow-xl hover:shadow-slate-100/50 dark:hover:shadow-black/30';

export const quickActionCardClassName = `${cardShellClassName} grid min-w-0 gap-4 overflow-hidden p-4`;

export const quickActionCopyClassName = 'grid min-w-0 grid-cols-1 gap-2 text-left';

export const cardTitleClassName = 'm-0 min-w-0 break-words [overflow-wrap:anywhere] text-[15px] font-bold leading-5 text-slate-850 dark:text-slate-200';

export const cardDescriptionClassName = 'm-0 min-w-0 break-words [overflow-wrap:anywhere] text-[13px] font-normal leading-5 text-slate-600 dark:text-slate-400';

export const listGridClassName = 'grid min-w-0 flex-1 grid-cols-1 auto-rows-max content-start gap-3';

export const cardsGridClassName = `${listGridClassName} grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] items-start`;

export const emptyGridClassName = 'min-h-[360px] grid-cols-1 place-items-center content-center';

export const cardClassName = `${cardShellClassName} flex min-w-0 max-w-full items-center justify-between gap-4 p-3 text-left`;

export const cardAsTileClassName = `${cardClassName} min-h-[238px] flex-col items-center spotlight-card`;

export const cardContentClassName = 'grid w-full min-w-0 flex-1 grid-cols-1 gap-1 text-left';

export const cardStrongClassName = 'min-w-0 truncate text-[15px] font-bold leading-5 text-slate-850 dark:text-slate-200';

export const cardMetaClassName = 'm-0 min-w-0 break-words [overflow-wrap:anywhere] text-[12px] font-medium leading-5 text-slate-550 dark:text-slate-450';

export const cardActionsClassName = 'flex w-full max-w-[360px] items-center justify-between gap-2';

export const cardActionsEndClassName = `${cardActionsClassName} justify-end`;

export const previewBaseClassName =
  'grid aspect-[1.68/1] w-full max-w-[360px] overflow-hidden rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60';

export const boardPreviewClassName =
  `${previewBaseClassName} bg-gradient-to-tr from-indigo-50/30 via-sky-50/20 to-emerald-50/15 [background:linear-gradient(90deg,rgba(31,35,40,0.035)_1px,transparent_1px),linear-gradient(rgba(31,35,40,0.035)_1px,transparent_1px),linear-gradient(to_top_right,rgba(99,102,241,0.06),rgba(14,165,233,0.04),rgba(16,185,129,0.02))] [background-size:12px_12px,12px_12px,auto] dark:from-slate-950 dark:to-slate-900/90 dark:[background:linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),rgba(0,0,0,0.2)] dark:[background-size:12px_12px]`;

export const articlePreviewClassName =
  `${previewBaseClassName} relative block bg-white dark:bg-slate-950 [background:linear-gradient(90deg,rgba(251,146,60,0.06)_1px,transparent_1px),linear-gradient(rgba(251,146,60,0.06)_1px,transparent_1px),linear-gradient(135deg,rgba(255,247,237,0.5),rgba(248,250,252,0.5)_58%,rgba(238,242,255,0.5))] [background-size:16px_16px,16px_16px,auto] dark:[background:linear-gradient(90deg,rgba(251,146,60,0.1)_1px,transparent_1px),linear-gradient(rgba(251,146,60,0.1)_1px,transparent_1px),rgba(0,0,0,0.2)] dark:[background-size:16px_16px]`;

export const agentPreviewClassName = `${boardPreviewClassName} place-items-center text-slate-600 dark:text-slate-400`;

export const assetGridClassName = 'grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(min(240px,100%),280px))] items-start justify-start gap-4';

export const assetCardClassName = `${cardShellClassName} group relative grid min-w-0 overflow-hidden`;

export const assetPreviewClassName = 'grid min-h-[164px] w-full place-items-center overflow-hidden bg-slate-100';

export const assetCardBodyClassName = 'grid gap-2 p-3 text-left';

export const modalBackdropClassName = 'fixed inset-0 z-[110] grid place-items-center bg-slate-950/35 p-5 backdrop-blur-sm';

export const modalPanelClassName =
  `${panelClassName} grid max-h-[min(840px,calc(100vh-40px))] w-[min(720px,calc(100vw-40px))] gap-4 overflow-auto p-5`;

export const modalHeaderClassName = 'flex items-start justify-between gap-4 max-[680px]:flex-col';

export const modalTitleClassName = 'm-0 text-xl font-black text-slate-950';

export const modalSubtitleClassName = 'm-0 text-sm text-slate-500';
