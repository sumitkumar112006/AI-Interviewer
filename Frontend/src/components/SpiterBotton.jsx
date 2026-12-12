import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { WebShotButton } from '@/components/ui/web-shot-button';

/**
 * SpiterBotton - Reusable Interactive Web-Shot Silk Button
 * Shoots spider silk threads towards the mouse cursor on hover.
 * 
 * Supports both link navigation (`to="/path"`) and click handlers (`onClick={...}`).
 * Can be reused anywhere across the app.
 */
export const SpiterBotton = ({
  to,
  onClick,
  children,
  size = 'md',
  color = '#2563eb', // Blue theme matching the KIVI brand
  reach = 140,
  threads = 5,
  className = '',
  disabled = false,
  ...rest
}) => {
  const navigate = useNavigate();

  const handleClick = (e) => {
    if (disabled) return;
    if (onClick) {
      onClick(e);
    }
    if (to && !e.defaultPrevented) {
      navigate(to);
    }
  };

  return (
    <WebShotButton
      size={size}
      color={color}
      reach={reach}
      threads={threads}
      onClick={handleClick}
      disabled={disabled}
      className={className}
      {...rest}
    >
      {children || (
        <>
          Start with your role
          <ArrowRight size={16} className="ml-1" />
        </>
      )}
    </WebShotButton>
  );
};

export default SpiterBotton;
