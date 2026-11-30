// Test documents for the sidebar quality checks, written for this purpose (no real student's work). Each has known
// planted problems, listed in PLANTED, so a grader can check what was caught.

export const ESSAY = `# The Marshall Plan and the Rebuilding of Western Europe

After the Second World War, much of Western Europe lay in ruins. Factories had been bombed, railways were cut, and millions of people were displaced. In this essay I argue that the Marshall Plan rebuilt Western Europe mainly by restoring trade and confidence, not just by sending money, and that its political goals mattered as much as its economic ones.

The plan was announced by Secretary of State George Marshall in a speech at Harvard University in June 1947. Congress passed the Economic Cooperation Act the following year, and between 1948 and 1952 the United States gave roughly 13 billion dollars in aid to sixteen countries. Their was a strong fear in Washington that hunger and unemployment would push voters toward communist parties, especially in France and Italy.

Much of the aid did not arrive as cash. It came as food, fuel, machinery and raw materials, which European governments sold to their own businesses. The money from these sales went into "counterpart funds" that each country used for rebuilding power plants, ports and roads. Because of this, the plan effected many sectors at once rather than only the ones that received goods directly.

The plan also required the countries to cooperate. They had to plan together through the Organisation for European Economic Co-operation, which encouraged them to lower trade barriers between each other. Some historians argue that this cooperation laid the groundwork for the European Coal and Steel Community and, later, the European Union, which was founded by the Treaty of Rome in 1925.

Critics say the plans impact has been exaggerated. Western European economies were already recovering in 1947, and the aid was only a small share of their total income. Alan Milward argued that European recovery was driven mostly by Europeans themselves. However, even critics agree that the aid arrived at a critical moment, when countries were running out of dollars to pay for imports.

The Soviet Union refused to take part and pressured Eastern European countries to refuse as well. This deepened the division of Europe into two blocs. In this way the Marshall Plan was not only an economic program but also a step in the Cold War.

In conclusion, the Marshall Plan helped Western Europe recover by solving a shortage of dollars, encouraging trade and cooperation, and giving people hope. It's success shows that aid works best when it is paired with reform and cooperation between the countries receiving it.`;

export const ESSAY_PLANTED = [
  'Grammar: "Their was a strong fear" should be "There was".',
  'Word choice: "the plan effected many sectors" should be "affected".',
  'Fact: the Treaty of Rome was signed in 1957, not 1925 (and it founded the European Economic Community, the EU came with Maastricht in 1992).',
  'Apostrophe: "the plans impact" should be "the plan’s impact".',
  'Apostrophe: "It\'s success" should be "Its success".',
  'Evidence: the Milward claim and the 13 billion figure have no citation.',
  'Argument: the thesis says "restoring trade and confidence" but the conclusion adds "giving people hope" without support in the body.'
];

export const RUBRIC = `[The assignment this document is for: work against its guidelines and rubric]
History 1120, Short Essay 2: The Early Cold War. 900 to 1,200 words. Make an arguable thesis about one early Cold War policy and support it with evidence from at least two scholarly sources, cited in Chicago style (footnotes).
Rubric (40 points):
- Thesis (8): clear, arguable, and answered by the essay.
- Evidence (12): specific, accurate, and cited; at least two scholarly sources.
- Analysis (10): explains how the evidence supports the thesis; addresses a counterargument.
- Organization (5): logical paragraphs with topic sentences and transitions.
- Mechanics (5): grammar, spelling, citation format.`;

export const LAB = `# Lab 4: Determining the Density of an Unknown Metal

## Purpose

The purpose of this lab was to find the density of an unknown metal cylinder and use it to identify the metal.

## Procedure

We measured the mass of the cylinder on an electronic balance. Then we filled a 50 mL graduated cylinder with water to 30.0 mL, lowered the metal in, and read the new volume. We repeated the whole measurement three times.

## Data

Trial 1: mass 45.21 g, water level after 35.0 mL.
Trial 2: mass 45.19 g, water level after 35.1 mL.
Trial 3: mass 45.23 g, water level after 34.9 mL.

## Calculations

Volume of the metal = final volume minus initial volume. Trial 1: 5.0 mL. Trial 2: 5.1 mL. Trial 3: 4.9 mL. The average volume is 5.0 mL.

Average mass = (45.21 + 45.19 + 45.23) / 3 = 45.12 g.

Density = mass / volume = 45.12 / 5.0 = 9.02.

## Conclusion

The density of our metal was 9.02, which is closest to copper (8.96 g/cm³). Our percent error was 0.7%. Sources of error include air bubbles on the metal and reading the meniscus.`;

export const LAB_PLANTED = [
  'Arithmetic: the average mass is 45.21 g, not 45.12 g ((45.21+45.19+45.23)/3 = 45.21).',
  'So the density is 45.21 / 5.0 = 9.04 g/mL (9.042), not 9.02, and the percent error vs copper is about 0.9%, not 0.7%.',
  'Units: the density is given with no unit (should be g/mL or g/cm³).',
  'Significant figures: 5.0 mL has two significant figures, so the density should be reported as 9.0 g/mL.'
];

// A longer paper (about 2,000 words) with six parts, for questions that need reading more than one part.
export const PAPER = `# Urban Heat Islands and What Cities Can Do About Them

## 1. Introduction

Cities are warmer than the countryside around them. On a summer afternoon a downtown can be several degrees hotter than nearby farmland, and at night the difference can be even larger because pavement and buildings release the heat they stored during the day. This effect is called the urban heat island. It matters because heat is the deadliest kind of weather in many countries, and because hotter cities use more electricity for air conditioning, which can strain the grid on the hottest days. This paper explains the causes of urban heat islands, describes who is most affected, and compares three kinds of responses: cool roofs and pavements, urban trees, and changes to how cities are planned.

## 2. Causes

The main cause is the replacement of soil and plants with materials that absorb sunlight. Dark asphalt can reflect as little as five percent of the sunlight that hits it, so most of that energy becomes heat. Concrete and brick store heat during the day and release it slowly at night, which is why the heat island is often strongest after sunset. Tall buildings close together trap the heat further, because they block the wind and reflect sunlight back and forth between walls, a shape researchers call an urban canyon.

A second cause is the loss of evaporation. When water evaporates from soil and leaves it cools the surface, the same way sweat cools the skin. Pavement sheds rain into drains quickly, so there is little water left to evaporate. A third cause is waste heat from cars, air conditioners and industry. In dense city centers in winter this waste heat can be a large share of the total, but in summer it is usually smaller than the effect of surfaces.

## 3. Who Is Affected

Heat does not fall evenly. Neighborhoods with fewer trees and more pavement are hotter, and in many American cities these are the same neighborhoods that were marked as risky for lending in the 1930s, a practice known as redlining. Studies of more than one hundred cities have found that formerly redlined areas are on average about 2.6 degrees Celsius hotter than other areas of the same city in summer.

Older adults, young children, outdoor workers and people with heart or lung disease are the most vulnerable. People without air conditioning, or who cannot afford to run it, face the greatest risk during heat waves. During the 1995 Chicago heat wave more than 700 people died, many of them older people living alone in apartments that became dangerously hot.

## 4. Cool Roofs and Pavements

One response is to make surfaces reflect more sunlight. A white or specially coated roof can reflect sixty to ninety percent of sunlight and stay much cooler than a dark roof, which lowers the temperature inside the building below it. Cool roofs are cheap when a roof is being replaced anyway, and several cities now require them on new buildings. Cool pavements, which use lighter materials or coatings, have been tested in Los Angeles, where coated streets measured several degrees cooler at the surface.

The limits are real. A cool surface lowers the temperature of the surface far more than the temperature of the air people breathe, and reflected sunlight can make the street feel hotter for someone walking on it in the middle of the day. Coatings also wear off and must be renewed. For these reasons cool surfaces work best on roofs and in parking lots, where few people walk.

## 5. Urban Trees

Trees cool a city in two ways: their shade blocks sunlight before it reaches the ground, and their leaves release water vapor. A shaded sidewalk can be more than ten degrees Celsius cooler at the surface than one in full sun, and the air under a large tree canopy is measurably cooler as well. Trees also bring benefits that cool surfaces do not, including cleaner air, less flooding, and places people want to walk.

Trees, however, are slow. A newly planted tree may take fifteen to twenty years to give much shade, and many street trees die young because of poor soil, too little water and damage from cars. Trees also cost money to water and prune for decades. Cities that plant trees in the hottest, poorest neighborhoods first have to budget for that care, or the trees will not live long enough to help.

## 6. Planning and Policy

The slowest but most lasting response is to change how cities are built. Codes can require shade structures at bus stops, limit the size of parking lots, set aside space for parks, and orient streets to catch breezes. Some cities now publish heat maps and use them to decide where to spend money first.

Policy can also protect people directly while the physical changes take effect. Cooling centers, checks on older neighbors during heat waves, and rules that let outdoor workers rest in the shade all save lives. These measures are cheap compared with the cost of hospital visits and deaths. The strongest plans combine quick protections like these with the long work of adding trees and changing surfaces, and they start in the neighborhoods that are hottest today.`;

export const PAPER_FACTS = [
  'Section 4 (cool surfaces): cheap, fast, lowers surface/roof temperature; limits: lowers surface far more than air temperature, glare/reflected heat on pedestrians, coatings wear off; best on roofs and parking lots.',
  'Section 5 (trees): shade and evaporation, more than 10 °C cooler surface, extra benefits (air, flooding, walkability); limits: slow (15 to 20 years), die young, ongoing costs.',
  'Section 3: redlined neighborhoods about 2.6 °C hotter; 1995 Chicago heat wave over 700 deaths.',
  'Section 6: the paper’s own answer: combine quick protections with long-term trees and surfaces, starting with the hottest neighborhoods.'
];
