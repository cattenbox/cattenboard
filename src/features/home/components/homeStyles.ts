export const pageGridBackgroundClassName =
  'page-grid-background';

export const gridPageClassName =
  `h-screen overflow-auto p-0 ${pageGridBackgroundClassName}`;

export const authActionsClassName = 'fixed right-6 top-6 z-50 flex items-center gap-2';

export const authPanelShellClassName =
  'grid min-h-screen w-full place-items-center px-6 py-12 [min-height:100dvh] max-[680px]:px-4 max-[680px]:py-16';

export const authRoutePageClassName =
  `min-h-screen overflow-auto p-px flex items-center justify-center flex-col ${pageGridBackgroundClassName}`;

export const panelClassName =
  'rounded-lg border border-[color:var(--line)] bg-white/95 shadow-sm backdrop-blur-md';

export const authConfigPanelClassName = `${panelClassName} mx-auto mt-28 w-[min(560px,calc(100vw-48px))] p-5`;

export const statusTextClassName = 'm-0 text-sm text-slate-500';

export const appShellClassName =
  `flex min-h-screen w-full [min-height:100dvh] ${pageGridBackgroundClassName} max-[1050px]:flex-col`;

export const sidebarClassName =
  'relative sticky top-0 z-50 flex w-[var(--sidebar-width,64px)] min-w-[var(--sidebar-width,64px)] max-w-[var(--sidebar-width,64px)] shrink-0 basis-[var(--sidebar-width,64px)] self-stretch overflow-hidden flex-col items-center gap-2 rounded-none border-0 border-r border-[color:var(--line)] bg-white/95 px-2.5 py-3 text-sidebar-foreground shadow-none backdrop-blur [min-height:100dvh] max-[1050px]:h-auto max-[1050px]:min-h-0 max-[1050px]:w-full max-[1050px]:min-w-0 max-[1050px]:max-w-none max-[1050px]:basis-auto max-[1050px]:overflow-visible max-[1050px]:flex-row max-[1050px]:border-r-0 max-[1050px]:border-b max-[1050px]:px-3 max-[1050px]:py-2';

export const sidebarContentClassName = 'w-full items-center p-0';

export const railBrandClassName = 'grid size-10 place-items-center';

export const railNavClassName = 'grid w-full place-items-center gap-4 max-[1050px]:flex max-[1050px]:w-auto';

export const railNavExpandedClassName = 'grid w-full gap-3 max-[1050px]:flex max-[1050px]:w-auto';

export const railSpacerClassName = 'flex-1';

export const railButtonClassName =
  'grid size-10 shrink-0 place-items-center rounded-lg p-0 transition-colors [&>span]:sr-only';

export const railButtonExpandedClassName =
  'h-10 min-w-0 justify-start rounded-lg px-2 transition-colors [&>span]:min-w-0 [&>span]:truncate max-[1050px]:grid max-[1050px]:size-10 max-[1050px]:place-items-center max-[1050px]:p-0 max-[1050px]:[&>span]:sr-only';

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
  'min-w-0 flex-1 px-[clamp(24px,5vw,72px)] pb-14 pt-10 max-[1050px]:px-4 max-[1050px]:py-6';

export const contentClassName = 'mx-auto grid w-full max-w-[1480px] gap-6';

export const subpageContentClassName = 'mx-0 grid w-full max-w-none gap-6';

export const homeHeaderClassName =
  'relative z-[90] mx-auto mb-4 flex min-h-14 w-full max-w-[1480px] items-center justify-between gap-5 rounded-none border-0 bg-transparent px-3 py-2.5 shadow-none backdrop-blur-none max-[680px]:flex-col max-[680px]:items-start';

export const homeSearchSlotClassName =
  'relative z-[95] flex min-w-[280px] flex-1 justify-center max-[680px]:order-3 max-[680px]:w-full max-[680px]:min-w-0 max-[680px]:justify-start';

export const subpageHeaderClassName =
  'relative z-[90] mx-0 mb-6 flex min-h-14 w-full max-w-none items-start justify-between gap-5 rounded-none border-0 bg-transparent px-3 py-2.5 shadow-none backdrop-blur-none max-[680px]:flex-col';

export const brandClassName = 'flex items-center gap-2';

export const headerActionsClassName = 'flex items-center justify-end gap-2 max-[680px]:w-full max-[680px]:flex-wrap max-[680px]:justify-start';

export const eyebrowClassName = 'text-xs font-semibold text-slate-500';

export const pageTitleClassName = 'm-0 text-[28px] font-black leading-tight text-slate-950';

export const sectionClassName = `${panelClassName} w-full max-w-none p-4`;

export const sectionFillClassName = `${sectionClassName} flex min-h-[calc(100vh-172px)] flex-col`;

export const sectionHeaderClassName =
  'mb-4 flex items-center justify-between gap-3 max-[680px]:flex-col max-[680px]:items-start';

export const sectionTitleClassName = 'm-0 text-base font-extrabold text-slate-950';

export const sectionActionsClassName = 'flex items-center justify-end gap-2 max-[680px]:w-full max-[680px]:flex-wrap max-[680px]:justify-start';

export const generationPageClassName = 'grid w-full gap-7';

export const generationResultsSectionClassName = `${sectionClassName} grid gap-4`;

export const generationResultsGridClassName =
  'grid auto-rows-max content-start gap-3 grid-cols-[repeat(auto-fill,minmax(260px,1fr))] items-start';

export const generationResultsEmptyClassName = 'grid-cols-1 place-items-center content-center py-8';

export const quickActionsSectionClassName = 'grid gap-4';

export const quickActionGridClassName = 'grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-3';

export const cardShellClassName =
  'rounded-lg border border-slate-200 bg-white shadow-sm transition hover:-translate-y-px hover:shadow-md';

export const quickActionCardClassName = `${cardShellClassName} grid gap-4 overflow-hidden p-4`;

export const quickActionCopyClassName = 'grid gap-2 text-left';

export const cardTitleClassName = 'm-0 text-[15px] font-semibold leading-5 text-slate-800';

export const cardDescriptionClassName = 'm-0 text-[13px] font-normal leading-5 text-slate-600';

export const listGridClassName = 'grid flex-1 auto-rows-max content-start gap-3';

export const cardsGridClassName = `${listGridClassName} grid-cols-[repeat(auto-fill,minmax(260px,1fr))] items-start`;

export const emptyGridClassName = 'min-h-[360px] grid-cols-1 place-items-center content-center';

export const cardClassName = `${cardShellClassName} flex items-center justify-between gap-4 p-3 text-left`;

export const cardAsTileClassName = `${cardClassName} min-h-[238px] flex-col items-center`;

export const cardContentClassName = 'grid w-full min-w-0 flex-1 gap-1 text-left';

export const cardStrongClassName = 'truncate text-[15px] font-semibold leading-5 text-slate-800';

export const cardMetaClassName = 'm-0 text-[13px] font-normal leading-5 text-slate-600';

export const cardActionsClassName = 'flex w-full max-w-[360px] items-center justify-between gap-2';

export const cardActionsEndClassName = `${cardActionsClassName} justify-end`;

export const previewBaseClassName =
  'grid aspect-[1.68/1] w-full max-w-[360px] overflow-hidden rounded-lg border border-slate-200 bg-slate-50';

export const boardPreviewClassName =
  `${previewBaseClassName} [background:linear-gradient(90deg,rgba(var(--theme-rgb),0.08)_1px,transparent_1px),linear-gradient(rgba(var(--theme-rgb),0.08)_1px,transparent_1px),#fafafa] [background-size:18px_18px]`;

export const articlePreviewClassName =
  `${previewBaseClassName} relative block bg-white [background:linear-gradient(90deg,rgba(251,146,60,0.12)_1px,transparent_1px),linear-gradient(rgba(251,146,60,0.12)_1px,transparent_1px),linear-gradient(135deg,#fff7ed,#f8fafc_58%,#eef2ff)] [background-size:18px_18px,18px_18px,auto]`;

export const agentPreviewClassName = `${boardPreviewClassName} place-items-center text-slate-700`;

export const assetGridClassName = 'grid flex-1 grid-cols-[repeat(auto-fill,minmax(240px,280px))] items-start justify-start gap-4';

export const assetCardClassName = `${cardShellClassName} relative grid min-w-0 overflow-hidden`;

export const assetPreviewClassName = 'grid min-h-[164px] w-full place-items-center overflow-hidden bg-slate-100';

export const assetCardBodyClassName = 'grid gap-2 p-3 text-left';

export const modalBackdropClassName = 'fixed inset-0 z-[110] grid place-items-center bg-slate-950/35 p-5 backdrop-blur-sm';

export const modalPanelClassName =
  `${panelClassName} grid max-h-[min(840px,calc(100vh-40px))] w-[min(720px,calc(100vw-40px))] gap-4 overflow-auto p-5`;

export const modalHeaderClassName = 'flex items-start justify-between gap-4 max-[680px]:flex-col';

export const modalTitleClassName = 'm-0 text-xl font-black text-slate-950';

export const modalSubtitleClassName = 'm-0 text-sm text-slate-500';
