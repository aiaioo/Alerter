// While something is dragged (or painted) near the edge of the screen, or of a calendar's hours, they scroll, the faster
// the nearer the edge. Pointer drags make an edgeScroller of their own; the browser's drag and drop is looked after here.
const EDGE_ZONE = 110, EDGE_SPEED = 1200; // px from an edge where scrolling starts, and px a second at the edge
const EDGE_SLACK = 6; // px a drag must have gone towards an edge, so that one begun beside it does not scroll at once
const EDGE_REACH = 48; // px above or below the hours where something brought from elsewhere still scrolls them

// How fast to scroll, in px a second, with the pointer at "at" between "low" and "high"; below 0 is towards "low".
function edgeSpeed(at, low, high) {
  const zone = Math.min(EDGE_ZONE, (high - low) / 4);
  if (zone <= 0) return 0;
  const speed = depth => depth > 0 ? EDGE_SPEED * (0.08 + 0.92 * Math.min(1, depth) ** 2) : 0;
  return speed((at - high + zone) / zone) - speed((low + zone - at) / zone);
}

// "down" is where the drag began, and "scrolled" is called after each scroll, as what is under the pointer has changed
// though the pointer has not moved. { move(event), stop() }.
function edgeScroller(down, scrolled) {
  let at = null, frame = 0, last = 0;
  const owed = new Map(); // parts of a pixel not scrolled yet
  const whole = (key, by) => {
    const sum = (owed.get(key) || 0) + by, step = Math.trunc(sum);
    owed.set(key, sum - step);
    return step;
  };
  // A speed, unless the pointer has not yet gone that way.
  const wanted = (speed, gone) => speed && Math.sign(speed) * gone > EDGE_SLACK ? speed : 0;
  const room = (place, size, seen, by) => by < 0 ? place > 0 : by > 0 && place + seen < size - 1;

  // A drag begun on a calendar's hours has nowhere to go beyond them, so the page scrolls only while they are partly off
  // the screen that way.
  const onHours = !!document.elementFromPoint(down.clientX, down.clientY)?.closest(".scroll");
  const offScreen = by => {
    const box = document.querySelector(".scroll")?.getBoundingClientRect();
    return !box || (by > 0 ? box.bottom > innerHeight : box.top < 0);
  };

  function step(now) {
    const seconds = Math.min(0.05, (now - last) / 1000);
    last = now;
    const { clientX: x, clientY: y } = at;
    let page = wanted(edgeSpeed(y, 0, innerHeight), y - down.clientY), moved = false;
    for (const hours of document.querySelectorAll(".scroll")) {
      const box = hours.getBoundingClientRect();
      const top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight);
      // A drag begun on the hours scrolls them however far past their edge it goes.
      if (bottom <= top || (!onHours && (x < box.left || x > box.right || y < top - EDGE_REACH || y > bottom + EDGE_REACH))) continue;
      const up = wanted(edgeSpeed(y, top, bottom), y - down.clientY);
      const across = wanted(edgeSpeed(x, box.left, box.right), x - down.clientX);
      if (room(hours.scrollTop, hours.scrollHeight, hours.clientHeight, up)) {
        const by = whole("hours", up * seconds);
        hours.scrollTop += by;
        moved ||= !!by;
        page = 0; // the page waits until the hours are at their end
      }
      if (room(hours.scrollLeft, hours.scrollWidth, hours.clientWidth, across)) {
        const by = whole("across", across * seconds);
        hours.scrollLeft += by;
        moved ||= !!by;
      }
    }
    const by = page && (!onHours || offScreen(page)) && whole("page", page * seconds);
    if (by) {
      const before = scrollY;
      scrollBy({ top: by, behavior: "instant" });
      moved ||= scrollY !== before;
    }
    frame = requestAnimationFrame(step);
    if (moved) scrolled?.();
  }

  return {
    move(event) {
      at = event;
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

// Events and saved content dragged with the browser's own drag and drop.
if (typeof addEventListener === "function" && typeof document !== "undefined") {
  let drag = null, quiet = 0;
  const end = () => {
    drag?.stop();
    drag = null;
    clearTimeout(quiet);
  };
  addEventListener("dragstart", event => {
    end();
    drag = edgeScroller({ clientX: event.clientX, clientY: event.clientY });
  }, true);
  addEventListener("dragover", event => {
    if (!drag) return;
    drag.move({ clientX: event.clientX, clientY: event.clientY });
    // dragover keeps coming while something is held; without it the drag has left the page, or ended unannounced.
    clearTimeout(quiet);
    quiet = setTimeout(() => drag?.stop(), 300);
  });
  addEventListener("dragend", end, true);
  addEventListener("drop", end, true);
}

if (typeof module !== "undefined") module.exports = { EDGE_SPEED, edgeSpeed };
