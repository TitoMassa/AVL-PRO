import React from 'react';

interface LedSignboardProps {
  lineCode: string;
  ledText: string;
  color?: 'amber' | 'emerald' | 'cyan';
  compact?: boolean;
  subLabel?: string;
}

export const LedSignboard: React.FC<LedSignboardProps> = ({
  lineCode,
  ledText,
  color = 'amber',
  compact = false,
  subLabel,
}) => {
  return (
    <div className={`led-signboard led-signboard--${color} ${compact ? 'led-signboard--compact' : ''}`} role="status">
      <div className="led-signboard__matrix-overlay" aria-hidden="true" />
      <div className="led-signboard__line">{lineCode}</div>
      <div className="led-signboard__text-wrap">
        <div className="led-signboard__text">{ledText}</div>
        {subLabel && <div className="led-signboard__sub">{subLabel}</div>}
      </div>
    </div>
  );
};
