import type { ResourceSummary } from '../../../shared/resources';
import type { Messages } from '@/i18n';

export function resourceDescription(item: ResourceSummary, t: Messages) {
  const name = item.kind === 'mindmap' ? t.openMap : t.arrangeSlides;
  return item.count
    ? [name, item.count + ' ' + (item.kind === 'mindmap' ? t.topicCount : t.pageCount)].join(' · ')
    : name;
}

const branchColors = ['#3978ef', '#149c79', '#d97730'];
export function ResourcePreview({ item }: { item: ResourceSummary }) {
  const labels = item.preview ?? [item.title];
  const map = item.kind === 'mindmap';
  const outline = item.outline ?? [];
  const root = outline[0];
  const branches = outline.filter((n) => n.parent === root?.id).slice(0, 3);
  const groups = branches.length;
  const palette =
    item.theme === 'paper'
      ? ['#fff8ea', '#713715']
      : item.theme === 'ocean'
        ? ['#dcf6f5', '#075d59']
        : ['#172d50', '#f0f7ff'];
  const clip = (text: string, n: number) =>
    Array.from(text).length > n
      ? Array.from(text)
          .slice(0, n - 1)
          .join('') + '…'
      : text;
  return (
    <svg className="resource-preview" viewBox="0 0 480 270" width="100%" aria-hidden="true">
      <rect width="480" height="270" fill={map ? '#edf7f4' : palette[0]} />
      {map ? (
        <g fontSize="12" textAnchor="middle">
          <rect x={groups ? 22 : 164} y="119" width={groups ? 120 : 152} height="32" rx="8" fill="#193353" />
          <text x={groups ? 82 : 240} y="139" fill="white">
            {clip(root?.label || item.title, 9)}
          </text>
          {branches.map(({ id, label }, i) => {
            const y = 135 + (i - (groups - 1) / 2) * 78,
              color = branchColors[i];
            return (
              <g key={i}>
                <path
                  d={'M142 135 C170 135 164 ' + y + ' 192 ' + y}
                  stroke={color}
                  strokeWidth="1.5"
                  fill="none"
                />
                <rect x="192" y={y - 15} width="110" height="30" rx="7" fill={color} fillOpacity=".14" />
                <text x="247" y={y + 4} fill="#193353">
                  {clip(label, 8)}
                </text>
                {outline
                  .filter((n) => n.parent === id)
                  .slice(0, 2)
                  .map(({ label: leaf }, j) => {
                    const top = y + (j ? 17 : -17);
                    return (
                      <g key={j}>
                        <path
                          d={'M302 ' + y + ' C328 ' + y + ' 321 ' + top + ' 350 ' + top}
                          stroke={color}
                          fill="none"
                        />
                        <rect x="350" width="110" y={top - 13} height="26" rx="6" fill="white" stroke={color} />
                        <text x="405" y={top + 4} fill="#193353">
                          {clip(leaf, 8)}
                        </text>
                      </g>
                    );
                  })}
              </g>
            );
          })}
        </g>
      ) : (
        <g fill={palette[1]}>
          <rect x="36" width="48" height="6" rx="2" />
          <text x="36" y="129" fontSize="29" fontWeight="700">
            {clip(labels[0] || item.title, 13)}
          </text>
          <text x="36" y="166" fontSize="15">
            {clip(labels[1]?.split('\n')[0] || '', 26)}
          </text>
          <text x="420" y="245" fontSize="13">
            01
          </text>
        </g>
      )}
    </svg>
  );
}
