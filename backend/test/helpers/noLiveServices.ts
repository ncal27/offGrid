// Tests never call real outside services. Tests that need trail photos or weather
// plug in a stand-in (_setCommonsFetcherForTests, _setWeatherFetcherForTests), which overrides this.
process.env.OFFGRID_TRAIL_PHOTOS = 'off';
process.env.OFFGRID_WEATHER = 'off';
process.env.OFFGRID_PARK_LOOKUP = 'off'; // park-by-name fallback: tests plug in _setPlaceFinderForTests
process.env.OFFGRID_ELEVATION = 'off'; // live-import difficulty: tests plug in _setElevationFetcherForTests
