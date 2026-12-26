# Acadivo design system ("School day")

One look for the website and the mobile app. Three ideas carry it:

1. **The school-day sky.** Every home screen and the login page open on a school skyline whose sky follows the
   time of day (dawn, day, dusk, night). It is the one bold thing; everything around it stays calm.
2. **One colour and one icon per area of school life.** Attendance is always leaf green with the calendar-check,
   fees are always marigold with the wallet. A parent who cannot read well still finds "fees" by its colour.
3. **What needs you comes first.** Home screens start with the few things waiting for this person today, then
   big tiles for the daily jobs, then numbers.

## Colour

Restful pine-tinted neutrals; never pure black, never blue-grey navy. HSL values.

| Token | Light | Dark | Use |
|---|---|---|---|
| background (mist) | 150 24% 96.5% | 168 24% 7% | page |
| card | 0 0% 100% | 167 20% 10.5% | cards |
| popover | 0 0% 100% | 167 19% 13% | menus, dialogs |
| foreground (ink) | 170 32% 11% | 150 18% 93% | text |
| muted | 150 18% 93.5% | 166 15% 15.5% | quiet fills |
| muted-foreground | 166 9% 37% | 155 9% 66% | secondary text (AA) |
| border | 152 16% 88% | 166 13% 19% | hairlines |
| primary (pine) | 164 74% 24% | 156 50% 54% | the one main action per screen |
| marigold | 38 94% 54% | 40 92% 62% | brand accent: the logo stroke, small highlights. Never body text |
| success / warning / destructive / info | see globals.css | | states only, never decoration |

### Areas (tile colour; white icon on it in light mode)

| Area key | HSL light | HSL dark | Used for | Icon (web lucide / app Material rounded) |
|---|---|---|---|---|
| pine | 164 66% 28% | 158 46% 52% | home, classes, schools | LayoutDashboard, School / home, school |
| leaf | 142 55% 34% | 142 48% 56% | attendance | CalendarCheck / event_available |
| sky | 212 72% 48% | 210 80% 67% | homework, subjects | BookOpenCheck, PenSquare / menu_book |
| violet | 262 48% 55% | 262 68% 75% | marks, exams, results, progress reports, grading, AI | Trophy, FileText, Sparkles / emoji_events, description, auto_awesome |
| marigold | 33 90% 40% | 38 88% 60% | fees, payments, plans, school van | Wallet, CreditCard, Bus / account_balance_wallet, directions_bus |
| teal | 188 72% 33% | 186 58% 56% | messages, online classes | MessageCircle, Video / chat_bubble, videocam |
| indigo | 232 48% 54% | 230 78% 76% | timetable, meetings, analytics | CalendarDays, Handshake, BarChart3 / calendar_view_week, handshake, insights |
| coral | 14 70% 50% | 14 78% 67% | questions, send message to groups | MessagesSquare, Send / forum, campaign |
| rose | 336 58% 50% | 336 70% 73% | notices, notifications, offers, ads | Megaphone, Bell, Gift / push_pin, notifications, local_offer |
| clay | 22 42% 42% | 24 45% 66% | library, canteen | Library, UtensilsCrossed / local_library, restaurant |
| slate | 178 18% 36% | 170 14% 66% | people, settings, audit | Users, Settings / groups, settings |

Forms: *solid* = area colour with a soft top-left light, white icon (tiles, home grid). *soft* = area colour at 12%
(16% in dark) with the area colour as icon colour (lists, menu, page headers).
In charts a series takes its meaning: paid/present = success, late/partial = warning, overdue/absent = destructive;
otherwise the area colour of the page in one hue, not a rainbow.

## Type

- **Lexend** (designed to be easier to read) for headings, big numbers, buttons and tile labels: 600, sizes 28/22/18/16.
- **Figtree** for body text and tables: 400/500/600. Body 15, small 13, never below 12.
- **Noto Nastaliq Urdu** for Urdu. Latin letters inside Urdu text use Figtree/Lexend. Nastaliq needs line-height
  1.9–2.1 and one size larger than Latin: never under 13 px, tab-bar labels at least 12 px. No letter-spacing.
- Sentence case. Numbers use tabular figures in tables. Numbers, IDs, times and amounts are LTR islands but aligned to the
  *start side of the layout* (right in Urdu).

## Shape, depth, space

- Radii: cards and sheets 20, tiles and inputs 14, icon tiles 14 (28 % of size), pills full.
- Cards: white on mist, hairline border, one very soft pine-tinted shadow. No shadow stacks. Dark: border only.
- Spacing scale 4: 8 · 12 · 16 · 20 · 24 · 32. Phone page padding 16. Section gap 24.
- Touch targets at least 44 px; the main action of a phone form is full width and sticks above the tab bar.

## Skyline hero

Sky gradients (top → bottom): dawn #2F5D73 → #C98B79 → #F6C995 · day #0E6B66 → #2C9A8A → #A5DBBF ·
dusk #343A6B → #A05A78 → #F0A565 · night #0A1C28 → #123A43 → #1D5751. Phases by local hour: dawn 5–8, day 8–16,
dusk 16–19, night otherwise. White text sits on the start side with a darkening scrim (AA). On the end side, bottom: a school with
arched doors and windows, a small clock tower, trees, far domes and roofs in 2–3 translucent layers; two paper kites by day, stars and a crescent at
night, lit windows at dusk/night. Kites sway and clouds drift slowly; nothing moves with reduced motion.

## Motion

Short and quiet: 150–220 ms ease-out. Cards of a home screen rise 8 px with a 40 ms stagger, once. A saved job gets a
drawn tick. Buttons press to 98 %. No looping motion except the hero's kites and clouds. Respect reduced motion.

## Words

Plain, short, the same word for the same thing everywhere. A button says what happens ("Save attendance").
Empty screens say what will appear here and offer the first step. Errors say what to do. Urdu is everyday Urdu, not a translation of jargon.

## Ease rules

1. Never ask for something the app knows: preselect the teacher's class, today's date, the only child.
2. Choices of up to 8 known options are tappable chips or cards, not drop-downs.
3. Two stat tiles per row on phones. A home screen's daily jobs are visible without scrolling far.
4. Whole rows are tappable; one visible main action per screen; dangerous actions sit last, apart, and ask first.
5. After saving: say what was saved and offer the next step.
6. A disabled button always tells why (or stay enabled and point at the missing field).
