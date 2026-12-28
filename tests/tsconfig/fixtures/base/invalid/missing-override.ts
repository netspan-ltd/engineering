class BaseLabel {
  label(): string {
    return 'base';
  }
}

export class ActiveLabel extends BaseLabel {
  label(): string {
    return 'active';
  }
}
