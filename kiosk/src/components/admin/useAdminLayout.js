import useBreakpoint from '../../hooks/useBreakpoint';

// Admin-specific layout flags on top of the shared breakpoints:
//  - isMobile: the phone-ish layout AdminPanel has always used (<= 768px)
//  - touch:    tablets and below, where controls need >= 44px targets
//  - btnSize:  shared Button size to use ("md" on touch, "sm" on desktop)
const useAdminLayout = () => {
  const { isSmallTablet, isTablet } = useBreakpoint();
  return { isMobile: isSmallTablet, touch: isTablet, btnSize: isTablet ? 'md' : 'sm' };
};

export default useAdminLayout;
