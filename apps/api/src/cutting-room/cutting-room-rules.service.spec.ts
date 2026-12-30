import { Logger } from '@nestjs/common';
import type { SettingsService } from '../settings/settings.service';
import { CuttingRoomRulesService } from './cutting-room-rules.service';

describe('CuttingRoomRulesService', () => {
  const setup = () => {
    const settingsService = {
      getInternalSettings: jest
        .fn()
        .mockResolvedValue({ settings: {}, secrets: {} }),
      updateSettings: jest.fn().mockResolvedValue(undefined),
    };
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const service = new CuttingRoomRulesService(
      settingsService as unknown as SettingsService,
    );
    return { service, warn };
  };

  afterEach(() => jest.restoreAllMocks());

  it('logs when a submitted minimum does not fit under the maximum', async () => {
    const { service, warn } = setup();

    const rules = await service.updateRules('user-1', {
      replacementMinMovieGb: 20,
      replacementMaxMovieGb: 15,
    });

    expect(rules.replacementMinMovieGb).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('replacementMinMovieGb'),
    );
  });

  it('stays quiet when the submitted minimum is kept', async () => {
    const { service, warn } = setup();

    const rules = await service.updateRules('user-1', {
      replacementMinMovieGb: 5,
      replacementMaxMovieGb: 15,
    });

    expect(rules.replacementMinMovieGb).toBe(5);
    expect(warn).not.toHaveBeenCalled();
  });
});
