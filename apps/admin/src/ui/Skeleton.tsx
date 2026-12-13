import './Skeleton.css';

export function Skeleton({ width = '100%', height = 14, radius = 8 }: { width?: number | string; height?: number | string; radius?: number }) {
  return <span className="ui-skel" aria-hidden style={{ width, height, borderRadius: radius }} />;
}

export function SkeletonRows({ rows }: { rows: number }) {
  return (
    <div className="ui-skel-rows" role="status" aria-label="Memuat">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={18} />)}
    </div>
  );
}
