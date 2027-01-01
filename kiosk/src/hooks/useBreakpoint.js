import { useEffect, useState } from 'react';

// Single source for the screen size tiers. Every screen reads its size here.
export const BREAKPOINTS = { mobile: 600, smallTablet: 768, tablet: 1024, kiosk: 1200, tallScreen: 1000 };

const compute = () => {
  const { innerWidth: width, innerHeight: height } = window;
  const isMobile = width <= BREAKPOINTS.mobile;
  // The clock, sign in and account screens are laid out for an iPad on the
  // wall, so for them a tablet runs from phone size up to 1200 wide.
  const isKioskTablet = !isMobile && width <= BREAKPOINTS.kiosk;
  return {
    width,
    height,
    isMobile,
    isSmallTablet: width <= BREAKPOINTS.smallTablet,
    isTablet: width <= BREAKPOINTS.tablet,
    isWide: width > BREAKPOINTS.kiosk,
    isUprightTablet: isKioskTablet && height > width,
    // Full-size PIN keys need about 1000px of height. Anything shorter (a full
    // screen iPad is 820, most laptops less) gets keys sized to fit.
    isShortScreen: !isMobile && height < BREAKPOINTS.tallScreen
  };
};

const useBreakpoint = () => {
  const [state, setState] = useState(compute);

  useEffect(() => {
    const onChange = () => setState(compute());
    const orientation = window.screen?.orientation;
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    orientation?.addEventListener?.('change', onChange);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('orientationchange', onChange);
      orientation?.removeEventListener?.('change', onChange);
    };
  }, []);

  return state;
};

export default useBreakpoint;
