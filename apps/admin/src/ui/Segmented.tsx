import { motion } from 'motion/react';
import { useId } from 'react';
import './Segmented.css';

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  const id = useId();
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className="ui-seg-opt" onClick={() => onChange(v)}>
          {v === value && <motion.span layoutId={`seg-${id}`} className="ui-seg-ind" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
          <span className="ui-seg-text">{text}</span>
        </button>
      ))}
    </div>
  );
}
