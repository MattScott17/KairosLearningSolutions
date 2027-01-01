import { textSize, radius } from '../../styles/scale';
import React, { useState } from 'react';
import { dayText, formatInZone, hoursText, timeText } from '@shared/format.mjs';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import { cardStyle, tableStyle, tableHeadCellStyle, tableCellStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import { colors } from '@shared/colors.mjs';

const TH_LABELS = ['Date', 'Type', 'Student', 'Clock In', 'Clock Out', 'Hours', 'Status', 'Actions'];

const toggleChipStyle = (active, colors) => ({
  display: 'inline-block',
  padding: '2px 8px',
  minHeight: '24px',
  backgroundColor: active ? colors.activeBg : colors.bg,
  color: active ? 'white' : colors.fg,
  borderRadius: radius.card,
  fontSize: textSize.small,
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

const EditHistory = ({ entry, timezone }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
    {entry.edits.map((edit, idx) => (
      <div key={idx} style={{
        backgroundColor: 'white', padding: '10px 12px', borderRadius: radius.box,
        border: `1px solid ${colors.warningBorder}`, fontSize: textSize.note
      }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginBottom: edit.changes || edit.previous ? '8px' : 0 }}>
          <div><strong>Edited By:</strong> {edit.editedBy}</div>
          <div><strong>When:</strong> {formatInZone(edit.timestamp, timezone, 'MM/dd h:mm a')}</div>
          <div><strong>Comment:</strong> {edit.comment}</div>
        </div>
        {(edit.changes?.clockIn || edit.changes?.clockOut) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', padding: '6px 8px', backgroundColor: colors.warningTint, borderRadius: radius.box, fontSize: textSize.small }}>
            {edit.changes.clockIn && (
              <div>
                <strong>Clock In:</strong>{' '}
                {edit.previous?.clockIn ? (
                  <><span style={{ textDecoration: 'line-through', color: colors.textFaint }}>{timeText(edit.previous.clockIn, timezone)}</span> → </>
                ) : null}
                <span style={{ color: colors.success, fontWeight: 500 }}>{timeText(edit.changes.clockIn, timezone)}</span>
              </div>
            )}
            {edit.changes.clockOut && (
              <div>
                <strong>Clock Out:</strong>{' '}
                {edit.previous?.clockOut ? (
                  <><span style={{ textDecoration: 'line-through', color: colors.textFaint }}>{timeText(edit.previous.clockOut, timezone)}</span> → </>
                ) : null}
                <span style={{ color: colors.success, fontWeight: 500 }}>{timeText(edit.changes.clockOut, timezone)}</span>
              </div>
            )}
            {edit.previous?.totalHours != null && (
              <div>
                <strong>Hours:</strong>{' '}
                <span style={{ textDecoration: 'line-through', color: colors.textFaint }}>{hoursText(edit.previous.totalHours)}</span> → <span style={{ color: colors.success, fontWeight: 500 }}>{hoursText(hoursAfterEdit(entry.edits, idx, entry.totalHours))}</span>
              </div>
            )}
          </div>
        )}
      </div>
    ))}
  </div>
);

// One collapsible card per employee with their entries for the pay period.
const EmployeeEntriesCard = ({ person, timezone, expanded, onToggle, onEditEntry }) => {
  const { btnSize } = useAdminLayout();
  const [expandedEditId, setExpandedEditId] = useState(null);
  const [expandedNotesId, setExpandedNotesId] = useState(null);

  return (
    <div style={{ ...cardStyle, marginBottom: '20px', padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        style={{
          width: '100%', backgroundColor: colors.brand, color: 'white', padding: '16px 24px', border: 'none',
          cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          textAlign: 'left', fontFamily: 'inherit'
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: textSize.heading, fontWeight: 600, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{person.name}</h3>
          <p style={{ fontSize: textSize.body, opacity: 0.9, margin: '4px 0 0' }}>
            {hoursText(person.totalHours)} hours ({person.sessions} {person.sessions === 1 ? 'entry' : 'entries'})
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
          <table style={{ ...tableStyle, minWidth: '760px' }}>
            <thead>
              <tr>
                {TH_LABELS.map((header) => (
                  <th key={header} scope="col" style={tableHeadCellStyle}>
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {person.entries.map((entry) => {
                const hasEdits = entry.edits && entry.edits.length > 0;
                const hasNotes = entry.notes && entry.notes.trim().length > 0;
                const isExpanded = expandedEditId === entry.id;
                const isNotesExpanded = expandedNotesId === entry.id;

                return (
                  <React.Fragment key={entry.id}>
                    <tr style={{
                      borderBottom: (isExpanded || isNotesExpanded) ? 'none' : `1px solid ${colors.line}`,
                      backgroundColor: hasEdits ? colors.warningTint : 'white'
                    }}>
                      <td style={tableCellStyle}>{dayText(entry.clockIn, timezone)}</td>
                      <td style={{ ...tableCellStyle, textTransform: 'capitalize' }}>{entry.type}</td>
                      <td style={tableCellStyle}>{entry.studentName || 'N/A'}</td>
                      <td style={tableCellStyle}>{timeText(entry.clockIn, timezone)}</td>
                      <td style={tableCellStyle}>{entry.clockOut ? timeText(entry.clockOut, timezone) : '-'}</td>
                      <td style={{ ...tableCellStyle, fontWeight: 600 }}>{hoursText(entry.totalHours)}</td>
                      <td style={tableCellStyle}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {hasEdits && (
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => setExpandedEditId(isExpanded ? null : entry.id)}
                              style={toggleChipStyle(isExpanded, { bg: colors.warningTint, fg: colors.warning, activeBg: colors.warning })}
                            >
                              Edited ({entry.edits.length}) {isExpanded ? '▲' : '▼'}
                            </button>
                          )}
                          {entry.isAutoClockOut && <Badge style={{ backgroundColor: colors.warningTint, color: colors.warning, fontWeight: 500 }}>Auto</Badge>}
                          {entry.isManualEntry && <Badge tone="info" style={{ color: colors.info, fontWeight: 500 }}>Manual</Badge>}
                          {hasNotes && (
                            <button
                              type="button"
                              aria-expanded={isNotesExpanded}
                              onClick={() => setExpandedNotesId(isNotesExpanded ? null : entry.id)}
                              style={toggleChipStyle(isNotesExpanded, { bg: colors.successTint, fg: colors.success, activeBg: colors.success })}
                            >
                              Notes {isNotesExpanded ? '▲' : '▼'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td style={tableCellStyle}>
                        <Button
                          variant="secondary"
                          size={btnSize}
                          onClick={() => onEditEntry(entry)}
                          aria-label={`Edit entry for ${entry.employeeName} on ${dayText(entry.clockIn, timezone)}`}
                        >
                          Edit
                        </Button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr style={{ borderBottom: `1px solid ${colors.line}` }}>
                        <td colSpan={8} style={{ padding: '0 16px 12px', backgroundColor: colors.warningTint }}>
                          <EditHistory entry={entry} timezone={timezone} />
                        </td>
                      </tr>
                    )}
                    {isNotesExpanded && (
                      <tr style={{ borderBottom: `1px solid ${colors.line}` }}>
                        <td colSpan={8} style={{ padding: '0 16px 12px', backgroundColor: colors.successTint }}>
                          <div style={{
                            backgroundColor: 'white', padding: '12px 16px', borderRadius: radius.box,
                            border: `1px solid ${colors.successBorder}`, fontSize: textSize.note, color: colors.textBody
                          }}>
                            <div style={{ fontSize: textSize.tiny, fontWeight: 600, color: colors.success, textTransform: 'uppercase', marginBottom: '6px' }}>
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
