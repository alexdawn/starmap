Plan create a local 3d star map. Using something like html canvas and 3JS. Result will be hosted on itch. Problem with existing ones are they often are slow to render or don't give a good sense of perspective or depth, they also show too many or too few stars.

Solution is to try something like the elite radar. Add a disk that matches the galactic plane, this can have compass points to give a sense of direction.

From that disk project lines to each star sprite, and draw smaller parallel disks of equal size so perspective works to handle the fact that different stars have different luminosity.

Name labels should show common star name and distance from the current focused star. There should be an options to show luminosity, colour and size.

Limit the distance that name labels, and the lines and the disks are rendered out to. The camera should snap to sol and using scroll wheel for zoom and click drag to pan around the snapped star. Clicking nearby stars should then shift the center of focus to them.

data source ideally something already mapped to xyz and a dataset that focuses on as complete a set of local stars as possible (within 50-100 parsecs) to sol instead of visible stars. Maybe https://www.math.uwaterloo.ca/tsp/star/hyg_data.html unless there is something better?

## answers

1. go with a) but with descending/ascending marker line and a small foot on the main compass disk
2. yes that sounds sensible
3. correct disk is centred around the star in focus always parllel to the galactic plane
4. give the four cardinal directions names, we can swap to degrees if it's too cluttered. Distance rings as well sounds good but again maybe optional if it is cluttered
5. Skip size if it's not easy, it doesn't make a lot of sense without a fake scale
6. make that a toggle
7. again slider in an options menu, there's enough settings that the options menu should be expandable / hidable
8. again good option for a slider, also the importance of culling the nearside of the camera I don't want the sphere inside the disc being hidden by the nearside stars, anything nearside very close to the camera might need to be faded out. We might need to be much more zoomed in to avoid clutter and only showing nearest neighbours. I think we can only judge for sure once we see the map
9. yes read that as a camera "orbit"
10. yes smooth glide, and yes filter the selectable stars, we can offer a hover highlight over the disk in focus.
11. yes though save for a phase two if performant search is a struggle
12. grouping the label makes sense to avoid clutter, we'll see what the star sprite/icons look like before judging if they need merging as well
13. yes
14. lets go with AT-HYG we can merge in CNS5 later if need be. Include them all, though the brightness filter here might help
15. yes please transform as a build step
16. yes please attribute

good plan please implement

## done

* UI is too cluttered on mobile some suggestions:
  * the options menu instead of an accordion needs to show one section at a time with arrow buttons left right and a short summary "settings 1/5" or better yet a progress pip or indicator that shows how many pages there are.
  * when options are open on mobile it should fill the main display, there should be a small preview window for how the settings are changing the map
  * fly to button should also be in the top left panel alongside move-to (rename jump to) and route-to
  * the top left info panel and the lore panel both have too many rows to fit on mobile, lore will have to be a pop up modal
* label clutter, remove the arrow glyph for the distant features, remove the pipe | glyph on the compass
* move all text to a localization file so it is easier to manage rework all user facing text strings
* the render is highly optimised, hence it should be fine to default the star draw distance to 100pc
* fly to is currently showing the star cluster outline circles but no other UI, it gets a little repetitive on long routes, the fly through settings should have an toggle to show or hide the route line and star labels for nearby stars
* when zoomed in the influence bubbles have jagged edges at the seems between bubbles, any idea of the cause of that?

* keep the 100pc unaltered for fly throughs, the white wall is a cool effect
* remove the dotted circle/ellipses for clusters in fly through
* toggle for faction legend
* clear loaded lore should clear all lore even the placeholder
* drop down to support more than one lore.md
* at some aspect ratios the star search looks a little weird when pushed to the top middle (problem is it is top middle of the right 2/3rds of the screen, and no borders align with either the left pane or the options drop down)
* put the credits in the general options if screen is too small to show credits on map

* option presets (built-ins + save your own, P cycles)
* faction system alphabetical index list (click a faction name in the legend; opens a large filterable modal)
* toggle each faction within the legend (click its swatch; heading folds the legend)
* distant star labels also apply for the brightest nearby stars (the bright stars visible from earth)
* option to show constellation lines but drawn in 3D so can see how arbitrary they are

* draw distance now defaults to the full map span (stars reach ~141 pc, so ~340 pc with the edge fade), so the whole sphere is drawn from any focus; fly-throughs keep the 100 pc white wall
* faction toggle also hides that faction's lore labels and highlights
* unaligned lore systems get their own legend row, toggle and index; lore labels use faction colours (hollow ◇ when unaligned)
* lore labels limited by distance and count, ranked by distance ÷ influence (capitals double)
* options, preset and hidden factions remembered between visits; reset all options
* copy link to this view (changed options + focus / route in the URL)
* view the sky from Earth (E): sky preset, Sol hidden, camera zoomed into Sol; compass points kept without the disk
* loading progress bar
* keyboard shortcuts overlay (?)
* copy route as text
* μ Sgr (Polis) and other naked-eye stars with no usable parallax restored to the far sky layer and the constellation lines

## polish

battle tech is even bigger than the 100pc area.
