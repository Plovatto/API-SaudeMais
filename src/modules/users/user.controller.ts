import type { RequestHandler } from 'express';
import { clientInfo } from '../../lib/client-ip.js';
import { idParams } from '../../lib/params.js';
import { authOf } from '../../middleware/auth.js';
import { changePasswordSchema, loginSchema, updateProfileSchema } from './user.model.js';
import type { UserService } from './user.service.js';

export interface UserController {
  login: RequestHandler;
  logout: RequestHandler;
  profile: RequestHandler;
  updateProfile: RequestHandler;
  changePassword: RequestHandler;
  sessions: RequestHandler;
  logoutEverywhere: RequestHandler;
  endSession: RequestHandler;
  endOtherSessions: RequestHandler;
}

export function createUserController(service: UserService): UserController {
  return {
    login: async (req, res) => {
      res.status(200).json(await service.login(loginSchema.parse(req.body), clientInfo(req)));
    },
    logout: async (req, res) => {
      await service.logout(authOf(req).sessionId);
      res.status(204).end();
    },
    profile: async (req, res) => {
      res.json(await service.profile(authOf(req).user.id));
    },
    updateProfile: async (req, res) => {
      res.json(await service.updateProfile(authOf(req).user.id, updateProfileSchema.parse(req.body)));
    },
    changePassword: async (req, res) => {
      await service.changePassword(authOf(req), changePasswordSchema.parse(req.body));
      res.status(204).end();
    },
    sessions: async (req, res) => {
      res.json(await service.listSessions(authOf(req)));
    },
    logoutEverywhere: async (req, res) => {
      await service.logoutEverywhere(authOf(req));
      res.status(204).end();
    },
    endSession: async (req, res) => {
      await service.endSession(authOf(req), idParams.parse(req.params).id);
      res.status(204).end();
    },
    endOtherSessions: async (req, res) => {
      await service.endOtherSessions(authOf(req));
      res.status(204).end();
    },
  };
}
