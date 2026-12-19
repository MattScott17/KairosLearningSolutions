const EmptyState = ({ title, description, action, style }) => (
  <div
    style={{
      textAlign: 'center',
      padding: '32px 16px',
      color: '#4b5563',
      ...style
    }}
  >
    <div style={{ fontSize: '16px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>{title}</div>
    {description && <div style={{ fontSize: '14px', marginBottom: action ? '16px' : 0 }}>{description}</div>}
    {action}
  </div>
);

export default EmptyState;
