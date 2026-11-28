// Tests never call real outside services. Tests that need trail photos plug
// in a stand-in with _setCommonsFetcherForTests, which overrides this.
process.env.OFFGRID_TRAIL_PHOTOS = 'off';
