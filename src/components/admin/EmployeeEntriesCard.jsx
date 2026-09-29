import React, { useState } from 'react';
import { format } from 'date-fns';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import { cardStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';

const TH_LABELS = ['Date', 'Type', 'Student', 'Clock In', 'Clock Out', 'Hours', 'Status', 'Actions'];
const cell = { padding: '12px 16px', fontSize: '14px' };

const toggleChipStyle = (active, colors) => ({
  display: 'inline-block',
  padding: '2px 8px',
  minHeight: '24px',
  backgroundColor: active ? colors.activeBg : colors.bg,
  color: active ? 'white' : colors.fg,
  borderRadius: '12px',
  fontSize: '12px',
  fontWeight: 500,
  border: 'none',
  cursor: 'pointer',
  fontFamily: 'inherit'
});

// Hours after edit i = the pre-edit hours recorded by the next edit that
// captured them; only the latest such edit resolves to the entry's current hours.
const hoursAfterEdit = (edits, idx, currentHours) => {
  const next = edits.slice(idx + 1).find((e) => e.previous?.totalHours != null);
  return next ? next.previous.totalHours : currentHours;
};

const EditHistory = ({ entry }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
    {entry.edits.map((edit, idx) => (
      <div key={idx} style={{
        backgroundColor: 'white', padding: '10px 12px', borderRadius: '8px',
        border: '1px solid #fde68a', fontSize: '13px'
      }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginBottom: edit.changes || edit.previous ? '8px' : 0 }}>
          <div><strong>Edited By:</strong> {edit.editedBy}</div>
          <div><strong>When:</strong> {format(new Date(edit.timestamp), 'MM/dd h:mm a')}</div>
          <div><strong>Comment:</strong> {edit.comment}</div>
        </div>
        {(edit.changes?.clockIn || edit.changes?.clockOut) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', padding: '6px 8px', backgroundColor: '#fefce8', borderRadius: '6px', fontSize: '12px' }}>
            {edit.changes.clockIn && (
              <div>
                <strong>Clock In:</strong>{' '}
                {edit.previous?.clockIn ? (
                  <><span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{format(new Date(edit.previous.clockIn), 'h:mm a')}</span> → </>
                ) : null}
                <span style={{ color: '#16a34a', fontWeight: 500 }}>{format(new Date(edit.changes.clockIn), 'h:mm a')}</span>
              </div>
            )}
            {edit.changes.clockOut && (
              <div>
                <strong>Clock Out:</strong>{' '}
                {edit.previous?.clockOut ? (
                  <><span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{format(new Date(edit.previous.clockOut), 'h:mm a')}</span> → </>
                ) : null}
                <span style={{ color: '#16a34a', fontWeight: 500 }}>{format(new Date(edit.changes.clockOut), 'h:mm a')}</span>
              </div>
            )}
            {edit.previous?.totalHours != null && (
              <div>
                <strong>Hours:</strong>{' '}
                <span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{edit.previous.totalHours.toFixed(2)}</span> → <span style={{ color: '#16a34a', fontWeight: 500 }}>{(hoursAfterEdit(entry.edits, idx, entry.totalHours) ?? 0).toFixed(2)}</span>
              </div>
            )}
          </div>
        )}
      </div>
    ))}
  </div>
);

// One collapsible card per employee with their entries for the pay period.
const EmployeeEntriesCard = ({ group, expanded, onToggle, onEditEntry }) => {
  const { btnSize } = useAdminLayout();
  const [expandedEditId, setExpandedEditId] = useState(null);
  const [expandedNotesId, setExpandedNotesId] = useState(null);
  const totalHours = group.entries.reduce((sum, entry) => sum + (entry.totalHours || 0), 0);

  return (
    <div style={{ ...cardStyle, marginBottom: '20px', padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        style={{
          width: '100%', backgroundColor: '#4e6b35', color: 'white', padding: '16px 24px', border: 'none',
          cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          textAlign: 'left', fontFamily: 'inherit'
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: '18px', fontWeight: 600, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{group.name}</h3>
          <p style={{ fontSize: '14px', opacity: 0.8, margin: '4px 0 0' }}>
            {totalHours.toFixed(2)} hours ({group.entries.length} {group.entries.length === 1 ? 'entry' : 'entries'})
          </p>
        </div>
        <svg
          width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s', flexShrink: 0 }}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {expanded && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: '760px', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                {TH_LABELS.map((header) => (
                  <th key={header} scope="col" style={{
                    padding: '12px 16px', textAlign: 'left', fontSize: '12px', fontWeight: 600,
                    color: '#6b7280', textTransform: 'uppercase'
                  }}>
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {group.entries.map((entry) => {
                const hasEdits = entry.edits && entry.edits.length > 0;
                const hasNotes = entry.notes && entry.notes.trim().length > 0;
                const clockInDate = new Date(entry.clockIn);
                const clockOutDate = entry.clockOut ? new Date(entry.clockOut) : null;
                const isExpanded = expandedEditId === entry.id;
                const isNotesExpanded = expandedNotesId === entry.id;

                return (
                  <React.Fragment key={entry.id}>
                    <tr style={{
                      borderBottom: (isExpanded || isNotesExpanded) ? 'none' : '1px solid #e5e7eb',
                      backgroundColor: hasEdits ? '#fffbeb' : 'white'
                    }}>
                      <td style={cell}>{format(clockInDate, 'MM/dd/yyyy')}</td>
                      <td style={{ ...cell, textTransform: 'capitalize' }}>{entry.type}</td>
                      <td style={cell}>{entry.studentName || 'N/A'}</td>
                      <td style={cell}>{format(clockInDate, 'h:mm a')}</td>
                      <td style={cell}>{clockOutDate ? format(clockOutDate, 'h:mm a') : '-'}</td>
                      <td style={{ ...cell, fontWeight: 600 }}>{entry.totalHours ? entry.totalHours.toFixed(2) : '0.00'}</td>
                      <td style={cell}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {hasEdits && (
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => setExpandedEditId(isExpanded ? null : entry.id)}
                              style={toggleChipStyle(isExpanded, { bg: '#fef3c7', fg: '#92400e', activeBg: '#92400e' })}
                            >
                              Edited ({entry.edits.length}) {isExpanded ? '▲' : '▼'}
                            </button>
                          )}
                          {entry.isAutoClockOut && <Badge style={{ backgroundColor: '#ffedd5', color: '#9a3412', fontWeight: 500 }}>Auto</Badge>}
                          {entry.isManualEntry && <Badge tone="info" style={{ color: '#1e40af', fontWeight: 500 }}>Manual</Badge>}
                          {hasNotes && (
                            <button
                              type="button"
                              aria-expanded={isNotesExpanded}
                              onClick={() => setExpandedNotesId(isNotesExpanded ? null : entry.id)}
                              style={toggleChipStyle(isNotesExpanded, { bg: '#d1fae5', fg: '#065f46', activeBg: '#065f46' })}
                            >
                              Notes {isNotesExpanded ? '▲' : '▼'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td style={cell}>
                        <Button
                          variant="secondary"
                          size={btnSize}
                          onClick={() => onEditEntry(entry)}
                          aria-label={`Edit entry for ${entry.employeeName} on ${format(clockInDate, 'MM/dd/yyyy')}`}
                        >
                          Edit
                        </Button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                        <td colSpan={8} style={{ padding: '0 16px 12px', backgroundColor: '#fffbeb' }}>
                          <EditHistory entry={entry} />
                        </td>
                      </tr>
                    )}
                    {isNotesExpanded && (
                      <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                        <td colSpan={8} style={{ padding: '0 16px 12px', backgroundColor: '#f0fdf4' }}>
                          <div style={{
                            backgroundColor: 'white', padding: '12px 16px', borderRadius: '8px',
                            border: '1px solid #bbf7d0', fontSize: '13px', color: '#374151'
                          }}>
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#065f46', textTransform: 'uppercase', marginBottom: '6px' }}>
                              Employee Notes
                            </div>
                            <div style={{ whiteSpace: 'pre-wrap' }}>{entry.notes}</div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default EmployeeEntriesCard;
