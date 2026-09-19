import { useEffect, useState } from 'react';

// Single source for the width tiers Login/Dashboard/AdminPanel each computed
// on their own (and disagreed on).
export const BREAKPOINTS = { mobile: 600, smallTablet: 768, tablet: 1024 };

const compute = (width) => ({
  width,
  isMobile: width <= BREAKPOINTS.mobile,
  isSmallTablet: width <= BREAKPOINTS.smallTablet,
  isTablet: width <= BREAKPOINTS.tablet,
  isDesktop: width > BREAKPOINTS.tablet
});

const useBreakpoint = () => {
  const [state, setState] = useState(() => compute(window.innerWidth));

  useEffect(() => {
    const onResize = () => setState(compute(window.innerWidth));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return state;
};

export default useBreakpoint;
