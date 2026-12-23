# Themes

An event's theme sets how its pages look: colors (light and dark), the heading font, and the mark that means "can make it" (a heart in Classic). The organizer picks it on the check screen or the pick-by-hand form, and it's saved with the event, so everyone who opens the link sees it. A link like `/?theme=dnd` opens the home page in that theme.

A theme changes only the look. The words, layout and buttons stay the same in every theme, because a theme can't know what the group is doing: a show or a practice, on the ice or off.

## Adding a theme

1. Add an entry to `THEMES` in `shared/themes.ts`: an `id` (lowercase, no spaces), a `name` for the picker, a `mark` (an SVG path in a 24 x 24 box), an optional heading font, and `light` and `dark` colors.
2. Check the colors are readable: text and buttons need a 4.5:1 contrast ratio, the mark 3:1. The color names in `ThemeColors` say which pairs matter.
3. Run the tests. Nothing else needs to change: the picker, the saved event and the MCP `create_event` tool all read the list.

Use fonts that come with phones and computers, so nothing extra is downloaded.

## The themes

**Classic.** The original look: pink background, blue buttons, a heart for "can make it".

**Neutral.** Plain: light grey and white, slate buttons, the phone's usual font, and a check mark. Nothing decorative.

**Improv.** Theater colors: curtain red on a warm cream, stage black in dark mode, a gold star for the mark, and a marquee-style slab font for headings.

**D&D.** Tabletop colors: parchment, oxblood and purple, dark and gold in dark mode, a d20 for the mark, and an old-book serif for headings.

**Ice skating.** Rink colors: ice white and cold blues, a snowflake for the mark, and a light, open heading font.
