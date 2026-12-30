import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdatePlexCollectionSettingsDto } from './dto/integrations.dto';
import { IntegrationsController } from './integrations.controller';

describe('IntegrationsController plex libraries', () => {
  const makeController = () => {
    const isRecord = (value: unknown): value is Record<string, unknown> =>
      Boolean(value) && typeof value === 'object' && !Array.isArray(value);

    const readNestedString = (
      input: Record<string, unknown>,
      path: string,
    ): string => {
      const resolved = path.split('.').reduce<unknown>((current, segment) => {
        if (!isRecord(current)) return undefined;
        return current[segment];
      }, input);
      return typeof resolved === 'string' ? resolved : '';
    };

    const readServiceSecret = (
      service: string,
      secrets: Record<string, unknown>,
    ): string => {
      const secretPathByService: Record<string, string> = {
        plex: 'plex.token',
        radarr: 'radarr.apiKey',
        sonarr: 'sonarr.apiKey',
        tmdb: 'tmdb.apiKey',
        seerr: 'seerr.apiKey',
        google: 'google.apiKey',
        keenable: 'keenable.apiKey',
        openai: 'openai.apiKey',
      };
      const path = secretPathByService[service];
      if (!path) return '';
      const nestedValue = readNestedString(secrets, path);
      if (nestedValue) return nestedValue;
      return service === 'plex' ? readNestedString(secrets, 'plexToken') : '';
    };

    const prisma = {
      $transaction: jest.fn(),
      freshReleaseMovieLibrary: { deleteMany: jest.fn() },
      freshReleaseShowLibrary: { deleteMany: jest.fn() },
      immaculateTasteMovieLibrary: { deleteMany: jest.fn() },
      immaculateTasteShowLibrary: { deleteMany: jest.fn() },
      watchedMovieRecommendationLibrary: { deleteMany: jest.fn() },
      watchedShowRecommendationLibrary: { deleteMany: jest.fn() },
    };
    const settingsService = {
      getInternalSettings: jest.fn(),
      updateSettings: jest.fn(),
      resolveServiceSecretInput: jest
        .fn()
        .mockResolvedValue({ value: '', source: 'none' }),
      readServiceSecret: jest.fn(readServiceSecret),
    };
    const plex = {
      listSharedUsersForServer: jest.fn(),
      suggestPreferredServerBaseUrl: jest.fn(),
    };
    const plexServer = {
      getSections: jest.fn(),
      getMachineIdentifier: jest.fn(),
      listCollectionsForSectionKey: jest.fn(),
      deleteCollection: jest.fn(),
    };
    const plexUsers = {
      ensureAdminPlexUser: jest.fn(),
      getOrCreateByPlexAccount: jest.fn(),
    };
    const seerr = {
      testConnection: jest.fn(),
    };
    const keenable = { testConnection: jest.fn() };
    const arrInstances = {};
    const jobsService = { runJob: jest.fn() };
    const controller = new IntegrationsController(
      prisma as never,
      settingsService as never,
      plex as never,
      plexServer as never,
      plexUsers as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      seerr as never,
      {} as never,
      arrInstances as never,
      jobsService as never,
      keenable as never,
    );
    return {
      controller,
      prisma,
      settingsService,
      plex,
      plexServer,
      plexUsers,
      seerr,
      keenable,
      arrInstances,
      jobsService,
    };
  };

  it('GET /plex/libraries returns selected state', async () => {
    const { controller, settingsService, plexServer } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl: 'http://plex:32400',
          librarySelection: {
            excludedSectionKeys: ['2'],
          },
        },
      },
      secrets: {
        plex: { token: 'token' },
      },
    });
    plexServer.getSections.mockResolvedValue([
      { key: '1', title: 'Movies', type: 'movie' },
      { key: '2', title: 'Shows', type: 'show' },
      { key: '3', title: 'Photos', type: 'photo' },
    ]);

    const res = await controller.plexLibraries({
      user: { id: 'u1' },
    } as never);

    expect(res.ok).toBe(true);
    expect(res.libraries).toEqual([
      { key: '1', title: 'Movies', type: 'movie', selected: true },
      { key: '2', title: 'Shows', type: 'show', selected: false },
    ]);
    expect(res.selectedSectionKeys).toEqual(['1']);
    expect(res.excludedSectionKeys).toEqual(['2']);
    expect(res.minimumRequired).toBe(1);
    expect(res.autoIncludeNewLibraries).toBe(true);
  });

  it('PUT /plex/libraries rejects empty selectedSectionKeys', async () => {
    const { controller, settingsService, plexServer } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: { plex: { baseUrl: 'http://plex:32400' } },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getSections.mockResolvedValue([
      { key: '1', title: 'Movies', type: 'movie' },
    ]);

    await expect(
      controller.savePlexLibraries({ user: { id: 'u1' } } as never, {
        selectedSectionKeys: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PUT /plex/libraries rejects unknown keys', async () => {
    const { controller, settingsService, plexServer } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: { plex: { baseUrl: 'http://plex:32400' } },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getSections.mockResolvedValue([
      { key: '1', title: 'Movies', type: 'movie' },
      { key: '2', title: 'Shows', type: 'show' },
    ]);

    await expect(
      controller.savePlexLibraries({ user: { id: 'u1' } } as never, {
        selectedSectionKeys: ['unknown'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PUT /plex/libraries persists excluded complement', async () => {
    const { controller, settingsService, plexServer } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: { plex: { baseUrl: 'http://plex:32400' } },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getSections.mockResolvedValue([
      { key: '1', title: 'Movies', type: 'movie' },
      { key: '2', title: 'Shows', type: 'show' },
      { key: '3', title: 'Kids Movies', type: 'movie' },
    ]);
    settingsService.updateSettings.mockResolvedValue({
      plex: {
        baseUrl: 'http://plex:32400',
        librarySelection: { excludedSectionKeys: ['3', '1'] },
      },
    });

    const res = await controller.savePlexLibraries(
      { user: { id: 'u1' } } as never,
      { selectedSectionKeys: ['2'] },
    );

    expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
      plex: {
        librarySelection: {
          excludedSectionKeys: ['3', '1'],
          excludedLibraries: [
            { key: '3', title: 'Kids Movies', type: 'movie' },
            { key: '1', title: 'Movies', type: 'movie' },
          ],
        },
      },
    });
    expect(res.selectedSectionKeys).toEqual(['2']);
    expect(res.excludedSectionKeys).toEqual(['3', '1']);
  });

  it('PUT /plex/libraries cleans deselected library data and curated Plex collections', async () => {
    const { controller, prisma, settingsService, plexServer } =
      makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl: 'http://plex:32400',
          librarySelection: { excludedSectionKeys: [] },
        },
      },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getSections.mockResolvedValue([
      { key: '1', title: 'Movies', type: 'movie' },
      { key: '2', title: 'Shows', type: 'show' },
    ]);
    settingsService.updateSettings.mockResolvedValue({
      plex: {
        baseUrl: 'http://plex:32400',
        librarySelection: { excludedSectionKeys: ['2'] },
      },
    });
    const mockedTx = [
      { count: 13 },
      { count: 12 },
      { count: 11 },
      { count: 7 },
      { count: 5 },
      { count: 3 },
    ];
    prisma.$transaction.mockResolvedValue(mockedTx);
    plexServer.listCollectionsForSectionKey.mockResolvedValue([
      { ratingKey: '101', title: 'Inspired by your Immaculate Taste (Admin)' },
      { ratingKey: '102', title: 'Some other collection' },
    ]);
    plexServer.deleteCollection.mockResolvedValue(undefined);

    const res = await controller.savePlexLibraries(
      { user: { id: 'u1' } } as never,
      { selectedSectionKeys: ['1'] },
    );

    expect(prisma.freshReleaseMovieLibrary.deleteMany).toHaveBeenCalledWith({
      where: { librarySectionKey: { in: ['2'] } },
    });
    expect(prisma.freshReleaseShowLibrary.deleteMany).toHaveBeenCalledWith({
      where: { librarySectionKey: { in: ['2'] } },
    });
    expect(prisma.immaculateTasteMovieLibrary.deleteMany).toHaveBeenCalledWith({
      where: { librarySectionKey: { in: ['2'] } },
    });
    expect(prisma.immaculateTasteShowLibrary.deleteMany).toHaveBeenCalledWith({
      where: { librarySectionKey: { in: ['2'] } },
    });
    expect(
      prisma.watchedMovieRecommendationLibrary.deleteMany,
    ).toHaveBeenCalledWith({
      where: { librarySectionKey: { in: ['2'] } },
    });
    expect(
      prisma.watchedShowRecommendationLibrary.deleteMany,
    ).toHaveBeenCalledWith({
      where: { librarySectionKey: { in: ['2'] } },
    });
    expect(plexServer.listCollectionsForSectionKey).toHaveBeenCalledWith({
      baseUrl: 'http://plex:32400',
      token: 'token',
      librarySectionKey: '2',
      take: 500,
    });
    expect(plexServer.deleteCollection).toHaveBeenCalledWith({
      baseUrl: 'http://plex:32400',
      token: 'token',
      collectionRatingKey: '101',
    });
    expect(res.selectedSectionKeys).toEqual(['1']);
    expect((res as Record<string, unknown>)['cleanup']).toBeTruthy();
  });

  it('PUT /plex/libraries can keep deselected library collections and data', async () => {
    const { controller, prisma, settingsService, plexServer } =
      makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl: 'http://plex:32400',
          librarySelection: { excludedSectionKeys: [] },
        },
      },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getSections.mockResolvedValue([
      { key: '1', title: 'Movies', type: 'movie' },
      { key: '2', title: 'Shows', type: 'show' },
    ]);
    settingsService.updateSettings.mockResolvedValue({
      plex: {
        baseUrl: 'http://plex:32400',
        librarySelection: { excludedSectionKeys: ['2'] },
      },
    });

    const res = await controller.savePlexLibraries(
      { user: { id: 'u1' } } as never,
      {
        selectedSectionKeys: ['1'],
        cleanupDeselectedLibraries: false,
      },
    );

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(
      prisma.immaculateTasteMovieLibrary.deleteMany,
    ).not.toHaveBeenCalled();
    expect(prisma.immaculateTasteShowLibrary.deleteMany).not.toHaveBeenCalled();
    expect(
      prisma.watchedMovieRecommendationLibrary.deleteMany,
    ).not.toHaveBeenCalled();
    expect(
      prisma.watchedShowRecommendationLibrary.deleteMany,
    ).not.toHaveBeenCalled();
    expect(plexServer.listCollectionsForSectionKey).not.toHaveBeenCalled();
    expect(plexServer.deleteCollection).not.toHaveBeenCalled();
    expect(res.selectedSectionKeys).toEqual(['1']);
    expect((res as Record<string, unknown>)['cleanup']).toBeUndefined();
  });

  it('POST /test/seerr validates with saved credentials', async () => {
    const { controller, settingsService, seerr } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        seerr: { baseUrl: 'http://localhost:5055' },
      },
      secrets: {
        seerr: { apiKey: 'secret' },
      },
    });
    seerr.testConnection.mockResolvedValue({ ok: true });

    const res = await controller.testSaved(
      { user: { id: 'u1' } } as never,
      'seerr',
      {},
    );

    expect(seerr.testConnection).toHaveBeenCalledWith({
      baseUrl: 'http://localhost:5055',
      apiKey: 'secret',
    });
    expect(res).toEqual({ ok: true, result: { ok: true } });
  });

  it('POST /test/seerr rejects cloud metadata hosts', async () => {
    const { controller, settingsService, seerr } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        seerr: { baseUrl: 'http://169.254.169.254' },
      },
      secrets: {
        seerr: { apiKey: 'secret' },
      },
    });

    await expect(
      controller.testSaved({ user: { id: 'u1' } } as never, 'seerr', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(seerr.testConnection).not.toHaveBeenCalled();
  });

  it('POST /test/seerr ignores prototype-inherited baseUrl fields', async () => {
    const { controller, settingsService, seerr } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        seerr: {},
      },
      secrets: {
        seerr: { apiKey: 'secret' },
      },
    });

    const body = Object.create({
      baseUrl: 'http://169.254.169.254',
    }) as Record<string, unknown>;

    await expect(
      controller.testSaved({ user: { id: 'u1' } } as never, 'seerr', body),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(seerr.testConnection).not.toHaveBeenCalled();
  });

  it('POST /test/plex falls back to suggested server URL and persists the working baseUrl', async () => {
    const { controller, settingsService, plex, plexServer } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl:
            'https://172-17-0-1.a40ab448ab3f4e13b0c8d896cbdb7909.plex.direct:32400',
        },
      },
      secrets: {
        plex: { token: 'token' },
      },
    });
    plexServer.getMachineIdentifier
      .mockRejectedValueOnce(new Error('connect failed'))
      .mockResolvedValueOnce('machine-1');
    plex.suggestPreferredServerBaseUrl.mockResolvedValue({
      suggestedBaseUrl: 'http://192.168.1.50:32400',
      suggestedBaseUrls: [
        'https://172-17-0-1.a40ab448ab3f4e13b0c8d896cbdb7909.plex.direct:32400',
        'http://192.168.1.50:32400',
      ],
    });

    const res = await controller.testSaved(
      { user: { id: 'u1' } } as never,
      'plex',
      {},
    );

    expect(plex.suggestPreferredServerBaseUrl).toHaveBeenCalledWith({
      plexToken: 'token',
    });
    expect(plexServer.getMachineIdentifier).toHaveBeenNthCalledWith(1, {
      baseUrl:
        'https://172-17-0-1.a40ab448ab3f4e13b0c8d896cbdb7909.plex.direct:32400',
      token: 'token',
    });
    expect(plexServer.getMachineIdentifier).toHaveBeenNthCalledWith(2, {
      baseUrl: 'http://172.17.0.1:32400',
      token: 'token',
    });
    expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
      plex: { baseUrl: 'http://172.17.0.1:32400' },
    });
    expect(res).toEqual({
      ok: true,
      summary: { machineIdentifier: 'machine-1' },
    });
  });

  it('POST /test/plex derives decoded-IP fallback from plex.direct URL when suggestions are unusable', async () => {
    const { controller, settingsService, plex, plexServer } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl:
            'https://172-17-0-1.a40ab448ab3f4e13b0c8d896cbdb7909.plex.direct:32400',
        },
      },
      secrets: {
        plex: { token: 'token' },
      },
    });
    plexServer.getMachineIdentifier
      .mockRejectedValueOnce(new Error('plex.direct failed'))
      .mockResolvedValueOnce('machine-from-decoded-ip');
    plex.suggestPreferredServerBaseUrl.mockResolvedValue({
      suggestedBaseUrl: null,
      suggestedBaseUrls: [],
    });

    const res = await controller.testSaved(
      { user: { id: 'u1' } } as never,
      'plex',
      {},
    );

    expect(plexServer.getMachineIdentifier).toHaveBeenNthCalledWith(1, {
      baseUrl:
        'https://172-17-0-1.a40ab448ab3f4e13b0c8d896cbdb7909.plex.direct:32400',
      token: 'token',
    });
    expect(plexServer.getMachineIdentifier).toHaveBeenNthCalledWith(2, {
      baseUrl: 'http://172.17.0.1:32400',
      token: 'token',
    });
    expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
      plex: { baseUrl: 'http://172.17.0.1:32400' },
    });
    expect(res).toEqual({
      ok: true,
      summary: { machineIdentifier: 'machine-from-decoded-ip' },
    });
  });

  it('POST /test/plex respects explicitly provided baseUrl and does not auto-fallback', async () => {
    const { controller, settingsService, plex, plexServer } = makeController();
    const explicitError = new Error('manual baseUrl failed');
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl: 'http://saved-base:32400',
        },
      },
      secrets: {
        plex: { token: 'token' },
      },
    });
    plexServer.getMachineIdentifier.mockRejectedValue(explicitError);

    await expect(
      controller.testSaved({ user: { id: 'u1' } } as never, 'plex', {
        baseUrl: 'http://manual-base:32400',
      }),
    ).rejects.toBe(explicitError);

    expect(plex.suggestPreferredServerBaseUrl).not.toHaveBeenCalled();
    expect(settingsService.updateSettings).not.toHaveBeenCalled();
  });

  it('GET /plex/monitoring-users returns selected state', async () => {
    const { controller, settingsService, plex, plexServer, plexUsers } =
      makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: {
          baseUrl: 'http://plex:32400',
          userMonitoring: {
            excludedPlexUserIds: ['plex-user-2'],
          },
        },
      },
      secrets: {
        plex: { token: 'token' },
      },
    });
    plexServer.getMachineIdentifier.mockResolvedValue('machine-1');
    plexUsers.ensureAdminPlexUser.mockResolvedValue({
      id: 'plex-admin',
      plexAccountId: 1,
      plexAccountTitle: 'Admin',
      isAdmin: true,
    });
    plex.listSharedUsersForServer.mockResolvedValue([
      {
        plexAccountId: 2,
        plexAccountTitle: 'Alice',
        username: 'Alice',
        email: null,
      },
      {
        plexAccountId: 3,
        plexAccountTitle: 'Bob',
        username: 'Bob',
        email: null,
      },
    ]);
    plexUsers.getOrCreateByPlexAccount
      .mockResolvedValueOnce({
        id: 'plex-user-2',
        plexAccountId: 2,
        plexAccountTitle: 'Alice',
        isAdmin: false,
      })
      .mockResolvedValueOnce({
        id: 'plex-user-3',
        plexAccountId: 3,
        plexAccountTitle: 'Bob',
        isAdmin: false,
      });

    const res = await controller.plexMonitoringUsers({
      user: { id: 'u1' },
    } as never);

    expect(res.ok).toBe(true);
    expect(res.defaultEnabled).toBe(true);
    expect(res.autoIncludeNewUsers).toBe(true);
    expect(res.selectedPlexUserIds).toEqual(['plex-admin', 'plex-user-3']);
    expect(res.excludedPlexUserIds).toEqual(['plex-user-2']);
  });

  it('PUT /plex/monitoring-users rejects unknown ids', async () => {
    const { controller, settingsService, plex, plexServer, plexUsers } =
      makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: { baseUrl: 'http://plex:32400' },
      },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getMachineIdentifier.mockResolvedValue('machine-1');
    plexUsers.ensureAdminPlexUser.mockResolvedValue({
      id: 'plex-admin',
      plexAccountId: 1,
      plexAccountTitle: 'Admin',
      isAdmin: true,
    });
    plex.listSharedUsersForServer.mockResolvedValue([]);

    await expect(
      controller.savePlexMonitoringUsers({ user: { id: 'u1' } } as never, {
        selectedPlexUserIds: ['missing'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PUT /plex/monitoring-users persists excluded complement', async () => {
    const { controller, settingsService, plex, plexServer, plexUsers } =
      makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {
        plex: { baseUrl: 'http://plex:32400' },
      },
      secrets: { plex: { token: 'token' } },
    });
    plexServer.getMachineIdentifier.mockResolvedValue('machine-1');
    plexUsers.ensureAdminPlexUser.mockResolvedValue({
      id: 'plex-admin',
      plexAccountId: 1,
      plexAccountTitle: 'Admin',
      isAdmin: true,
    });
    plex.listSharedUsersForServer.mockResolvedValue([
      {
        plexAccountId: 2,
        plexAccountTitle: 'Alice',
        username: 'Alice',
        email: null,
      },
    ]);
    plexUsers.getOrCreateByPlexAccount.mockResolvedValue({
      id: 'plex-user-2',
      plexAccountId: 2,
      plexAccountTitle: 'Alice',
      isAdmin: false,
    });
    settingsService.updateSettings.mockResolvedValue({
      plex: {
        baseUrl: 'http://plex:32400',
        userMonitoring: { excludedPlexUserIds: ['plex-user-2'] },
      },
    });

    const res = await controller.savePlexMonitoringUsers(
      { user: { id: 'u1' } } as never,
      { selectedPlexUserIds: ['plex-admin'] },
    );

    expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
      plex: {
        userMonitoring: {
          excludedPlexUserIds: ['plex-user-2'],
        },
      },
    });
    expect(res.selectedPlexUserIds).toEqual(['plex-admin']);
    expect(res.excludedPlexUserIds).toEqual(['plex-user-2']);
  });

  describe('/plex/collection-settings', () => {
    const DEFAULT_PINNING = { sharedHomeRows: true, excludedPlexUserIds: [] };
    const request = { user: { id: 'u1' } } as never;
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const toBody = async (value: unknown) =>
      (await pipe.transform(value, {
        type: 'body',
        metatype: UpdatePlexCollectionSettingsDto,
      })) as UpdatePlexCollectionSettingsDto;

    const setup = (
      libraryViewMode?: string,
      pinning?: { sharedHomeRows?: boolean; excludedPlexUserIds?: string[] },
    ) => {
      const context = makeController();
      const plex = {
        baseUrl: 'http://plex:32400',
        ...(libraryViewMode ? { collections: { libraryViewMode } } : {}),
        ...(pinning ? { pinning } : {}),
      };
      context.settingsService.getInternalSettings.mockResolvedValue({
        settings: { plex },
        secrets: { plex: { token: 'token' } },
      });
      context.settingsService.updateSettings.mockImplementation(
        (_userId: string, patch: { plex: object }) =>
          Promise.resolve({ plex: { ...plex, ...patch.plex } }),
      );
      context.jobsService.runJob.mockResolvedValue({ id: 'run-1' });
      context.plexServer.getMachineIdentifier.mockResolvedValue('machine-1');
      context.plexUsers.ensureAdminPlexUser.mockResolvedValue({
        id: 'plex-admin',
        plexAccountId: 1,
        plexAccountTitle: 'Admin',
        isAdmin: true,
      });
      context.plex.listSharedUsersForServer.mockResolvedValue([]);
      return context;
    };

    it('GET returns default when nothing is saved', async () => {
      const { controller } = setup();

      await expect(controller.plexCollectionSettings(request)).resolves.toEqual(
        { ok: true, libraryViewMode: 'default', ...DEFAULT_PINNING },
      );
    });

    it('PUT saves the mode and queues the apply job', async () => {
      const { controller, settingsService, jobsService } = setup();

      const result = await controller.savePlexCollectionSettings(
        request,
        await toBody({ libraryViewMode: 'hideItems' }),
      );

      expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
        plex: { collections: { libraryViewMode: 'hideItems' } },
      });
      expect(jobsService.runJob).toHaveBeenCalledWith({
        jobId: 'applyCollectionSettings',
        trigger: 'manual',
        dryRun: false,
        userId: 'u1',
        input: { scope: ['libraryView'] },
      });
      expect(result).toEqual({
        ok: true,
        libraryViewMode: 'hideItems',
        ...DEFAULT_PINNING,
        runId: 'run-1',
      });
    });

    it.each([
      ['the same value', { libraryViewMode: 'hideItems' }],
      ['an empty body', {}],
      ['null', { libraryViewMode: null }],
    ])('PUT with %s changes nothing', async (_label, value) => {
      const { controller, settingsService, jobsService } = setup('hideItems');

      const result = await controller.savePlexCollectionSettings(
        request,
        await toBody(value),
      );

      expect(settingsService.updateSettings).not.toHaveBeenCalled();
      expect(jobsService.runJob).not.toHaveBeenCalled();
      expect(result).toEqual({
        ok: true,
        libraryViewMode: 'hideItems',
        ...DEFAULT_PINNING,
        runId: null,
      });
    });

    it('PUT saves only the pinning choice that was sent', async () => {
      const { controller, settingsService, jobsService } = setup('hideItems', {
        excludedPlexUserIds: ['plex-admin'],
      });

      const result = await controller.savePlexCollectionSettings(
        request,
        await toBody({ sharedHomeRows: false }),
      );

      expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
        plex: { pinning: { sharedHomeRows: false } },
      });
      expect(jobsService.runJob).toHaveBeenCalledWith(
        expect.objectContaining({ input: { scope: ['pinning'] } }),
      );
      expect(result).toEqual({
        ok: true,
        libraryViewMode: 'hideItems',
        sharedHomeRows: false,
        excludedPlexUserIds: ['plex-admin'],
        runId: 'run-1',
      });
    });

    it('PUT queues one run for everything that changed', async () => {
      const { controller, settingsService, jobsService } = setup();

      await controller.savePlexCollectionSettings(
        request,
        await toBody({
          libraryViewMode: 'showBoth',
          excludedPlexUserIds: ['plex-admin'],
        }),
      );

      expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
        plex: {
          collections: { libraryViewMode: 'showBoth' },
          pinning: { excludedPlexUserIds: ['plex-admin'] },
        },
      });
      expect(jobsService.runJob).toHaveBeenCalledTimes(1);
      expect(jobsService.runJob).toHaveBeenCalledWith(
        expect.objectContaining({
          input: { scope: ['libraryView', 'pinning'] },
        }),
      );
    });

    it.each([
      ['the same values in another order', ['b', 'a']],
      ['duplicates', ['a', 'b', 'a']],
    ])('PUT with %s queues nothing', async (_label, excludedPlexUserIds) => {
      const { controller, settingsService, jobsService } = setup(undefined, {
        sharedHomeRows: false,
        excludedPlexUserIds: ['a', 'b'],
      });

      await controller.savePlexCollectionSettings(
        request,
        await toBody({ sharedHomeRows: false, excludedPlexUserIds }),
      );

      expect(settingsService.updateSettings).not.toHaveBeenCalled();
      expect(jobsService.runJob).not.toHaveBeenCalled();
    });

    it('PUT rejects unknown user ids and saves nothing', async () => {
      const { controller, settingsService, jobsService } = setup();

      await expect(
        controller.savePlexCollectionSettings(
          request,
          await toBody({
            sharedHomeRows: false,
            excludedPlexUserIds: ['missing'],
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(settingsService.updateSettings).not.toHaveBeenCalled();
      expect(jobsService.runJob).not.toHaveBeenCalled();
    });

    it('PUT keeps accepting a saved user who has left Plex', async () => {
      const { controller, settingsService } = setup(undefined, {
        excludedPlexUserIds: ['gone'],
      });

      await controller.savePlexCollectionSettings(
        request,
        await toBody({ excludedPlexUserIds: ['gone', 'plex-admin'] }),
      );

      expect(settingsService.updateSettings).toHaveBeenCalledWith('u1', {
        plex: { pinning: { excludedPlexUserIds: ['gone', 'plex-admin'] } },
      });
    });

    it.each([
      [{ sharedHomeRows: 'no' }],
      [{ excludedPlexUserIds: 'plex-admin' }],
      [{ excludedPlexUserIds: [5] }],
    ])('refuses the malformed body %j', async (value) => {
      await expect(toBody(value)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('PUT keeps the saved mode when the job cannot be queued', async () => {
      const { controller, jobsService } = setup();
      jobsService.runJob.mockRejectedValue(new Error('queue is full'));

      await expect(
        controller.savePlexCollectionSettings(
          request,
          await toBody({ libraryViewMode: 'showBoth' }),
        ),
      ).resolves.toEqual({
        ok: true,
        libraryViewMode: 'showBoth',
        ...DEFAULT_PINNING,
        runId: null,
      });
    });

    it('rejects an unknown mode', async () => {
      await expect(
        toBody({ libraryViewMode: 'hideEverything' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('POST /test/keenable uses the stored key', async () => {
    const { controller, settingsService, keenable } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {},
      secrets: { keenable: { apiKey: 'stored-key' } },
    });
    keenable.testConnection.mockResolvedValue({ ok: true });

    await expect(
      controller.testSaved({ user: { id: 'u1' } } as never, 'keenable', {}),
    ).resolves.toMatchObject({ ok: true });
    expect(keenable.testConnection).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: 'stored-key' }),
    );
  });

  it('POST /test/keenable rejects when no key is available', async () => {
    const { controller, settingsService, keenable } = makeController();
    settingsService.getInternalSettings.mockResolvedValue({
      settings: {},
      secrets: {},
    });

    await expect(
      controller.testSaved({ user: { id: 'u1' } } as never, 'keenable', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(keenable.testConnection).not.toHaveBeenCalled();
  });
});
