# MedSync design system

## Brand and tone

MedSync is an operational tool for system administrators, center managers, and inventory staff working across barangay health centers. The supplied mark combines a blue health-center symbol, cyan motion, and a red medical cross. The interface carries those colors into a calm, precise workspace: navy frames the work, blue marks primary action, cyan marks current navigation and focus, and red stays reserved for risk or destructive states.

## Core colors

| Role | Value | Use |
| --- | --- | --- |
| Primary blue | `#0B70AD` | Primary actions, links, selected controls |
| Deep navy | `#10243C` | Sidebar, strong headings, auth brand panel |
| Brand cyan | `#19A9CA` | Focus, active navigation icon, small identity accents |
| Page ground | `#F2F6FA` | Main application background |
| Surface | `#FFFFFF` | Forms, tables, panels, top bar |
| Border | `#D8E3EB` | Quiet separation and control boundaries |
| Brand soft | `#E8F5FA` | Secondary information surfaces and user mark |
| Green | `#15803D` | Active, approved, fulfilled, and inbound states |
| Amber | `#D97706` | Pending work and expiry attention |
| Red | `#B42318` | Errors, rejected, suspended, inactive, destructive states |

The red cross in the supplied logo is part of the mark. In the interface, red communicates operational risk; it is not a general action color.

## Typography and density

Use Geist for interface text because it is installed and remains clear at compact table sizes. Use the regular sans face for headings and controls; use Geist Mono only for fixed-width data. Keep page titles clear but compact, labels readable, and tables dense enough for operational scanning without shrinking touch targets.

## Application shell

- Keep role-specific navigation in the persistent navy sidebar. The selected item uses a blue surface and cyan icon; all items retain visible keyboard focus.
- Keep the top bar white and compact, with the current section, center context, user, and sign-out control.
- Use a cool, light neutral ground to distinguish the working surface from the navy shell. Add the faint connected-node pattern and pale blue ambient light behind the workspace, with low contrast around text and controls.
- Page headings use a compact pale-blue network banner with a small medical cross diagram. Keep the heading and action as the focus.
- Use white panels with a subtle border and 10–14px corners. Add only a soft, low-elevation shadow; avoid repeated decorative stripes and nested cards.
- Summary metrics stay connected in one strip. Use relevant icons and restrained accents with the existing live values; do not invent metrics.
- Empty states use a small healthcare or inventory symbol and short guidance. Keep them compact so tables do not appear empty by design.
- Use the supplied `public/medsync-logo.png` in the shell and auth entry points. `app/icon.png` provides the browser icon.

## Components and data states

- Preserve meaningful real-data summaries, role-specific information hierarchy, and working navigation.
- Tables keep search, sorting, pagination, row actions, loading, error, and empty states.
- Forms keep visible labels, native validation, clear success and error feedback, and confirmation for sensitive actions.
- Status colors appear only when they communicate a real operational state. Do not add sample metrics, decorative charts, or fabricated activity.
- On small screens, the sidebar becomes a dismissible drawer; panels stack, and wide tables remain horizontally scrollable.

## Code locations

- Tokens: `app/globals.css`
- Shared shell and modules: `components/medsync-workspace.tsx`
- Login and access-request shell: `components/auth-shell.tsx`
- Shared login and signup screens: `app/login/page.tsx`, `app/signup/page.tsx`
