import { readFileSync } from 'fs';
import { join } from 'path';

// The app's screens all sit on Lexi's cream background (#fdf4e3), so the phone's
// clock/battery bar must be dark to be readable. The landing page asked for a
// light one: white icons on cream (Ironhide: BUG-042). Checked in the source
// because the app itself has no test runner and the web build ignores it.
describe('Use case: the phone status bar is readable on every screen', () => {
  it('uses a dark status bar everywhere, including the landing page (Ironhide: BUG-042)', () => {
    const app = readFileSync(join(__dirname, '../../../app/App.tsx'), 'utf8');
    const styles = [...app.matchAll(/<StatusBar\s+style="(\w+)"/g)].map((m) => m[1]);
    expect(styles.length).toBeGreaterThan(0);
    expect(styles.filter((s) => s !== 'dark')).toEqual([]);
  });
});
